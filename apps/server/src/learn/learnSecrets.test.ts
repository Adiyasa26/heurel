import { assert, it } from "@effect/vitest";

import { hasLikelySecret } from "./learnSecrets.ts";

// Put together here, so that no scanner takes this file for a leak.
const VALUE = ["q8Zr41Lm", "Xv07TbNc"].join("");

it.each([
  `apiKey: "${VALUE}"`,
  `{"client_secret": "${VALUE}"}`,
  `const apiKey: string = "${VALUE}";`,
  `os.environ["API_KEY"] = "${VALUE}"`,
  `SECRET_KEY = '${VALUE}'`,
  `export DB_PASS=${VALUE} # the real one`,
  `password: ${VALUE}$%\r`,
  `token = \`${VALUE}\``,
  `Authorization: Bearer ${VALUE}${VALUE}`,
  `postgres://app:${VALUE}@db.internal/app`,
  `the key ${["sk", "live", VALUE].join("_")} works`,
  `${["-----BEGIN RSA", "PRIVATE KEY-----"].join(" ")}\nMIIE`,
])("finds a likely secret in %j", (text) => {
  assert.isTrue(hasLikelySecret(Buffer.from(text)));
  assert.isTrue(hasLikelySecret(Buffer.from(text, "utf16le")));
});

it.each([
  'password := os.Getenv("DB_PASSWORD_2")',
  "const apiKey = process.env.API_KEY;",
  'password: "Passw0rd123"',
  "API_KEY=your-key-1234",
  "API_KEY=${API_KEY_V2}",
  '"token": "color-gray-900"',
  'token = "NUMBER_42"',
  "token: spacing-16px",
  "postgres://user:password@localhost:5432/app",
  "A secret: never write a password down.",
])("lets the lesson text %j through", (text) => {
  assert.isFalse(hasLikelySecret(Buffer.from(text)));
});
