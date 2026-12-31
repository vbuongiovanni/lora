// npm run schema -w @lora/protocol
import { jsonSchema } from '../src/json-schema.ts';

process.stdout.write(`${JSON.stringify(jsonSchema(), null, 2)}\n`);
