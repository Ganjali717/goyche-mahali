import { randomBytes } from "node:crypto";
import { Api } from "../lib/api.mjs";
import { apply, config } from "../lib/apply.mjs";
import { ACCOUNT, Fake } from "./fake.mjs";
const fake = new Fake();
const c = config("staging", { CF_ACCOUNT_ID: ACCOUNT, CF_ZONE: "goychemahali.az", SITE_HOST: "staging.goychemahali.az", EDITORS: "a@example.com", MEDIA_SIGNING_KEY: randomBytes(32).toString("base64") });
await apply(new Api({ token: "test-token", fetch: fake.fetch, log() {} }), c, "");
console.log(JSON.stringify(fake.db.tunnels.at(-1).config));
