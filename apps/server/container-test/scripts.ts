// The server's scripts that need Linux but not Google: startup, disk formatting, package
// installation, sudo, monitoring numbers and the firewall.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { docker, extras, here, prefix, root, run } from './stack.ts';

export async function checkScripts(tools: string): Promise<void> {
  const name = `${prefix}-scripts`;
  extras.containers.push(name);
  // NET_ADMIN, so that the startup script's firewall rules are real, in this container only.
  const result = await run('docker', [
    'run', '--rm', '--name', name, '--memory', '300m', '--network', 'none', '--cap-add', 'NET_ADMIN',
    '--volume', `${join(root, 'infra')}:/infra:ro`, '--volume', `${here}:/test:ro`,
    tools, 'bash', '/test/scripts.sh',
  ]);
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /startup-ok/);
  const after = (word: string) => {
    const line = result.out.split('\n').find((text) => text.startsWith(`${word} `));
    assert(line, `no output for ${word}\n${result.out}`);
    return line.slice(word.length + 1);
  };

  const expected: Record<string, number> = { noDatabase: 0, upToDate: 0, behind: 500, unlistable: 3600 };
  for (const [word, lag] of Object.entries(expected)) {
    const { timeSeries } = JSON.parse(after(word));
    const value = (metric: string) =>
      timeSeries.filter((series: any) => series.metric.type === `custom.googleapis.com/lora/${metric}`);
    assert.equal(value('disk_used_percent').length, 2);
    assert(value('memory_available_percent')[0].points[0].value.doubleValue === 25);
    const measured = value('backup_lag_seconds')[0].points[0].value.doubleValue;
    // "behind" is measured against the clock, so allow for the test's own seconds.
    assert(measured >= lag && measured <= lag + 30, `${word}: lag ${measured}, expected ${lag}`);
  }

  // What a failed startup sends to Cloud Logging, which the alert in monitoring.tf looks for.
  const report = JSON.parse(after('report'));
  assert.equal(report.logName, 'projects/lora-test-project/logs/lora-setup');
  assert.deepEqual(report.resource.labels, {
    project_id: 'lora-test-project', instance_id: '1234567890', zone: 'europe-west1-b',
  });
  const { step, ...payload } = report.entries[0].jsonPayload;
  assert.match(step, /^line \d+$/);
  assert.deepEqual(payload, { event: 'setupFailed', instance: 'lora-test', exit: 1, attempt: 1 });
}

// Accepts connections on a port and keeps them until the other side closes.
const listener = `
  use IO::Socket::INET; use IO::Select;
  my $l = IO::Socket::INET->new(LocalPort => shift, Listen => 512, ReuseAddr => 1) or die;
  my $s = IO::Select->new($l);
  while (1) { for my $h ($s->can_read) {
    if ($h == $l) { $s->add($l->accept) } elsif (!sysread($h, my $b, 1)) { $s->remove($h); close $h } } }`;

// open ADDRESS COUNT SECONDS: opens connections to port 80, notes how many succeeded, holds them.
const open = `
  n=0
  for _ in $(seq 1 "$2"); do if exec {fd}<>"/dev/tcp/$1/80"; then n=$((n + 1)); fi; done 2>/dev/null
  echo "$n" | tee /tmp/count
  sleep "$3"`;

/**
 * firewall.sh with real rules, laid out as on the server: clients reach a "router" (the server),
 * which forwards its port 80 to a container on another network, as Docker does for Caddy.
 */
export async function checkFirewall(tools: string): Promise<void> {
  const front = `${prefix}-front`;
  const back = `${prefix}-back`;
  for (const network of [front, back]) {
    extras.networks.push(network);
    await docker('network', 'create', network);
  }
  const start = async (role: string, network: string, ...options: string[]) => {
    const name = `${prefix}-fw-${role}`;
    extras.containers.push(name);
    await docker(
      'run', '--detach', '--name', name, '--memory', '128m', '--cap-add', 'NET_ADMIN', '--network', network,
      ...options, '--volume', `${join(root, 'infra')}:/infra:ro`, tools, 'sleep', '600',
    );
    return name;
  };
  const server = await start('server', front, '--sysctl', 'net.ipv4.ip_forward=1');
  await docker('network', 'connect', back, server);
  const caddy = await start('caddy', back);
  const first = await start('first', front);
  const second = await start('second', front);
  const exec = (name: string, script: string, ...args: string[]) => docker('exec', name, 'bash', '-c', script, '-', ...args);
  const address = (name: string, network: string) =>
    docker('inspect', name, '--format', `{{(index .NetworkSettings.Networks "${network}").IPAddress}}`);
  const serverIp = await address(server, front);
  const caddyIp = await address(caddy, back);
  const firstIp = await address(first, front);
  const metadata = '169.254.169.254';

  await docker('exec', '--detach', caddy, 'perl', '-e', listener, '80');
  await exec(caddy, `ip address add ${metadata}/32 dev lo`);
  await exec(server, `ip route add ${metadata}/32 via ${caddyIp}`);
  for (const client of [first, second]) await exec(client, `ip route add ${metadata}/32 via ${serverIp}`);
  // What Docker itself sets up: its empty DOCKER-USER chain, and the published port.
  await exec(server, `
    iptables -N DOCKER-USER && iptables -A FORWARD -j DOCKER-USER
    iptables -t nat -A PREROUTING -d ${serverIp} -p tcp --dport 80 -j DNAT --to-destination ${caddyIp}
    iptables -t nat -A POSTROUTING -d ${caddyIp} -j MASQUERADE
    iptables -t nat -A POSTROUTING -d ${metadata} -j MASQUERADE
    mkdir -p /opt/lora && cp /infra/server/firewall.sh /opt/lora/`);
  // Only the first client counts as "Caddy's network" here.
  const apply = (...settings: string[]) =>
    exec(server, `printf '%s\\n' "$@" >/opt/lora/stack.env && /opt/lora/firewall.sh && iptables -S`,
      `LORA_EDGE_SUBNET=${firstIp}/32`, ...settings);

  const rules = await apply('LORA_CONNECTIONS_PER_ADDRESS=45');
  assert.equal(await apply('LORA_CONNECTIONS_PER_ADDRESS=45'), rules, 'a second run changed the rules');

  // 45 from each address: the limit is per address, and counts all its connections together.
  await docker('exec', '--detach', first, 'bash', '-c', open, '-', serverIp, '60', '60');
  await sleep(3000);
  assert.equal(await docker('exec', first, 'cat', '/tmp/count'), '45');
  assert.equal(await exec(second, open, serverIp, '60', '0'), '45');
  assert.equal(await exec(first, open, serverIp, '1', '0'), '0');

  const reaches = async (name: string, to: string, port: number, ...as: string[]) =>
    (await run('docker', [
      'exec', name, ...as, 'timeout', '3', 'bash', '-c', `exec 3<>/dev/tcp/${to}/${port}`,
    ])).code === 0;
  assert.equal(await reaches(first, metadata, 80), false, 'the edge network reaches the metadata server');
  assert.equal(await reaches(second, metadata, 80), true, 'the stand-in metadata server is not there');

  // On the server itself: root only, except for name lookups.
  await exec(server, `ip address add ${metadata}/32 dev lo`);
  for (const port of ['80', '53']) await docker('exec', '--detach', server, 'perl', '-e', listener, port);
  await sleep(500);
  const user = ['setpriv', '--reuid=1000', '--regid=1000', '--clear-groups'];
  assert.equal(await reaches(server, metadata, 80), true);
  assert.equal(await reaches(server, metadata, 80, ...user), false, 'a user reaches the metadata server');
  assert.equal(await reaches(server, metadata, 53, ...user), true, 'name lookups are blocked');

  // Both switches off.
  await apply('LORA_CONNECTIONS_PER_ADDRESS=0', 'LORA_BLOCK_METADATA_FOR_USERS=false');
  assert.equal(await reaches(server, metadata, 80, ...user), true);
  assert.equal(await exec(second, open, serverIp, '60', '0'), '60');
  await docker('rm', '--force', server, caddy, first, second);
}
