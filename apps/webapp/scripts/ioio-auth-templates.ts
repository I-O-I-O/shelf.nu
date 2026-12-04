import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  authEmailTypes,
  renderSupabaseAuthEmail,
} from "../app/emails/supabase-auth";

async function generate() {
  const destination = process.argv[2];
  const origin = process.argv[3];
  if (!destination || !origin || new URL(origin).origin !== origin) {
    throw new Error(
      "Usage: ioio-auth-templates.ts OUTPUT_DIR HTTPS_APP_ORIGIN"
    );
  }
  await mkdir(destination, { recursive: true });
  for (const flow of Object.keys(
    authEmailTypes
  ) as (keyof typeof authEmailTypes)[]) {
    const message = renderSupabaseAuthEmail(flow, origin);
    const file = flow.toLowerCase().replaceAll("_", "-");
    await writeFile(join(destination, `${file}.html`), message.html);
    await writeFile(join(destination, `${file}.txt`), message.text);
    process.stdout.write(`${flow}: ${message.subject}\n`);
  }
}
void generate();
