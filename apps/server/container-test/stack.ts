// Docker for the container tests. Everything made here is named lora-test-*, listens on 127.0.0.1
// and is removed at the end. Nothing else on the machine is touched.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { https, until, type Site } from './client.ts';

export const root = fileURLToPath(new URL('../../../', import.meta.url));
export const here = fileURLToPath(new URL('./', import.meta.url));
const serverScripts = join(root, 'infra/server');

export const runId = randomBytes(3).toString('hex');
export const prefix = `lora-test-${runId}`;
export const scratch = mkdtempSync(join(tmpdir(), `${prefix}-`));
/** Set to linux/amd64 to build and run for the production platform on another machine. */
const platform = process.env.LORA_TEST_PLATFORM;
const platformFlag = platform ? ['--platform', platform] : [];

export interface Result {
  code: number;
  out: string;
}

export function run(
  command: string,
  args: string[],
  options: { env?: Record<string, string>; input?: string; timeoutMs?: number } = {},
): Promise<Result> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      env: { ...process.env, ...options.env },
      stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout!.on('data', (data) => (out += data));
    child.stderr!.on('data', (data) => (out += data));
    const timer = setTimeout(() => child.kill('SIGKILL'), options.timeoutMs ?? 300_000);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, out });
    });
    if (options.input !== undefined) child.stdin!.end(options.input);
  });
}

export async function docker(...args: string[]): Promise<string> {
  const result = await run('docker', args);
  assert.equal(result.code, 0, `docker ${args.join(' ')}\n${result.out}`);
  return result.out.trim();
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export interface Images {
  repository: string;
  /** References by digest. v2 is the same server rebuilt; bad stops as soon as it starts. */
  v1: string;
  v2: string;
  bad: string;
  local: string;
}

const registry = `${prefix}-registry`;
const tags: string[] = [];
const stacks: Stack[] = [];
/** Whatever else a test makes, so that it is removed even when the run is interrupted. */
export const extras = { containers: [] as string[], networks: [] as string[], volumes: [] as string[] };

/** Ubuntu as on the server, with the firewall tools and its default sudo. */
export async function buildTools(): Promise<string> {
  const tag = `${prefix}-tools:latest`;
  const folder = join(scratch, 'tools');
  mkdirSync(folder);
  writeFileSync(
    join(folder, 'Dockerfile'),
    'FROM ubuntu:26.04\nRUN apt-get update && apt-get install -y --no-install-recommends iptables iproute2 perl sudo-rs\n',
  );
  tags.push(tag);
  await docker('build', '--provenance=false', '-t', tag, folder);
  return tag;
}

/** Builds the images and puts them in a registry of our own, so that releases really pull them. */
export async function publishImages(): Promise<Images> {
  const local = `${prefix}:v1`;
  tags.push(local);
  await docker('build', ...platformFlag, '--provenance=false', '-t', local, root);

  await docker('run', '-d', '--name', registry, '--memory', '128m', '-p', '127.0.0.1:0:5000', 'registry:3');
  const port = /:(\d+)$/.exec((await docker('port', registry, '5000/tcp')).split('\n')[0]!)![1];
  const repository = `127.0.0.1:${port}/${prefix}/lora`;
  await until('the registry', async () => (await run('docker', ['pull', `${repository}:none`])).out.includes('not found'));

  const publish = async (name: string, dockerfile: string | null): Promise<string> => {
    const tag = `${repository}:${name}`;
    tags.push(tag);
    if (dockerfile === null) await docker('tag', local, tag);
    else {
      const folder = join(scratch, name);
      mkdirSync(folder);
      writeFileSync(join(folder, 'Dockerfile'), dockerfile);
      await docker('build', ...platformFlag, '--provenance=false', '-t', tag, folder);
    }
    await docker('push', tag);
    const digests: string[] = JSON.parse(await docker('image', 'inspect', tag, '--format', '{{json .RepoDigests}}'));
    const found = digests.find((digest) => digest.startsWith(`${repository}@`));
    assert(found, `no digest for ${tag}`);
    // Forget it locally: the release has to fetch it.
    await docker('rmi', tag);
    return found;
  };
  return {
    repository,
    local,
    v1: await publish('v1', null),
    v2: await publish('v2', `FROM ${local}\nLABEL lora.test.version=2\n`),
    bad: await publish('bad', `FROM ${local}\nCMD ["node", "-e", "process.exit(1)"]\n`),
  };
}

/** One copy of the stack, run through the same scripts as the server. */
export class Stack implements Site {
  readonly name: string;
  readonly state: string;
  port = 0;
  ca = '';
  private env: Record<string, string> = {};
  private readonly images: Images;
  /** Logs of containers, saved before they are replaced. */
  readonly logs = new Map<string, Set<string>>();

  constructor(letter: string, images: Images) {
    this.name = `${prefix}-${letter}`;
    this.images = images;
    this.state = join(scratch, this.name);
    stacks.push(this);
  }

  /** `block` keeps the networks of stacks running at once apart. */
  async prepare(block: number, extra: Record<string, string> = {}): Promise<void> {
    mkdirSync(join(this.state, 'state'), { recursive: true });
    mkdirSync(join(this.state, 'bin'));
    this.port = await freePort();
    const second = 200 + (parseInt(runId.slice(0, 2), 16) % 50);
    const settings = {
      PUBLIC_BASE_URL: `https://localhost:${this.port}`,
      LORA_DOMAIN: 'localhost',
      LITESTREAM_REPLICA_URL: 'file:///replica/lora',
      // Frequent checkpoints, so that the server writes while Litestream moves the WAL along.
      LITESTREAM_CHECKPOINT_INTERVAL: '2s',
      LORA_REPOSITORY: this.images.repository,
      LORA_REGISTRY_LOGIN: 'none',
      LORA_BIND: '127.0.0.1',
      LORA_HTTP_PORT: String(await freePort()),
      LORA_HTTPS_PORT: String(this.port),
      LORA_EDGE_SUBNET: `10.${second}.${block}.0/26`,
      LORA_BACKUP_SUBNET: `10.${second}.${block}.64/26`,
      LORA_APP_SUBNET: `10.${second}.${block}.128/25`,
      LORA_APP_RANGE: `10.${second}.${block}.192/26`,
      LORA_PROXY_IP: `10.${second}.${block}.130`,
      ...extra,
    };
    const file = join(this.state, 'settings');
    writeFileSync(file, Object.entries(settings).map(([key, value]) => `${key}=${value}\n`).join(''));
    // As on the server, where these files sit together in /opt/lora and a test may change one.
    cpSync(join(root, 'infra/stack'), this.home, { recursive: true });
    // macOS has no flock, which start.sh uses; this one always gets the lock.
    if ((await run('bash', ['-c', 'command -v flock'])).code !== 0) {
      writeFileSync(join(this.state, 'bin/flock'), '#!/bin/sh\nexit 0\n');
      chmodSync(join(this.state, 'bin/flock'), 0o755);
    }
    this.env = {
      COMPOSE_PROJECT_NAME: this.name,
      LORA_HOME: this.home,
      LORA_STATE: join(this.state, 'state'),
      LORA_SETTINGS: file,
      LORA_OVERRIDE: join(here, 'compose.test.yaml'),
      TMPDIR: this.state,
    };
  }

  get home(): string {
    return join(this.state, 'home');
  }

  script(name: string, ...args: string[]): Promise<Result> {
    const env = { ...this.env };
    if (name === 'start.sh') env.PATH = `${join(this.state, 'bin')}${delimiter}${process.env.PATH}`;
    return run(join(serverScripts, name), args, { env });
  }

  async compose(...args: string[]): Promise<string> {
    const result = await this.script('compose.sh', ...args);
    assert.equal(result.code, 0, `compose ${args.join(' ')}\n${result.out}`);
    return result.out.trim();
  }

  /** What release.sh recorded. */
  released(): { current: string; previous: string } {
    const text = readFileSync(join(this.state, 'state/image.env'), 'utf8');
    return {
      current: /^LORA_IMAGE=(.*)$/m.exec(text)![1]!,
      previous: /^LORA_PREVIOUS_IMAGE=(.*)$/m.exec(text)![1]!,
    };
  }

  id(service: string): Promise<string> {
    return this.compose('ps', '--all', '--quiet', service);
  }

  inspect(id: string, format: string): Promise<string> {
    return docker('inspect', id, '--format', format);
  }

  async runningImage(): Promise<string> {
    return this.inspect(await this.id('lora'), '{{.Config.Image}}');
  }

  /** Waits for Lora to answer through Caddy. */
  async answering(ms = 45_000): Promise<void> {
    await until(
      'the server to answer through Caddy',
      async () => {
        this.ca ||= (await this.script('compose.sh', 'exec', '-T', 'caddy', 'cat', '/data/caddy/pki/authorities/local/root.crt')).out;
        if (!this.ca.startsWith('-----BEGIN')) {
          this.ca = '';
          return false;
        }
        return https(this, '/healthz').then(
          (reply) => reply.status === 200,
          () => false,
        );
      },
      ms,
    );
  }

  async saveLogs(): Promise<void> {
    for (const service of ['lora', 'caddy', 'litestream', 'restore']) {
      const result = await this.script('compose.sh', 'logs', '--no-color', '--no-log-prefix', service);
      const lines = this.logs.get(service) ?? new Set<string>();
      this.logs.set(service, lines);
      if (result.code === 0) for (const line of result.out.split('\n')) if (line) lines.add(line);
    }
  }

  log(service: string): string {
    return [...(this.logs.get(service) ?? [])].join('\n');
  }

  async remove(): Promise<void> {
    if (Object.keys(this.env).length === 0) return;
    const env = { ...this.env, LORA_IMAGE: this.images.local };
    await run(join(serverScripts, 'compose.sh'), ['down', '--volumes', '--remove-orphans', '--timeout', '5'], { env });
  }
}

/** Removes what this run made: containers, volumes, networks and its own images. */
export async function cleanUp(images: Images | undefined): Promise<void> {
  await Promise.all(stacks.map((stack) => stack.remove()));
  await run('docker', ['rm', '--force', '--volumes', registry, ...extras.containers]);
  for (const network of extras.networks) await run('docker', ['network', 'rm', network]);
  for (const volume of extras.volumes) await run('docker', ['volume', 'rm', volume]);
  const digests = images ? [images.v1, images.v2, images.bad] : [];
  for (const image of [...digests, ...tags]) await run('docker', ['rmi', image]);
}
