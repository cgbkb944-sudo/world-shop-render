import { readFileSync } from "node:fs";
import { Script } from "node:vm";

const source = readFileSync("cloudflare/miniapp-worker.js", "utf8");
const backslash = String.fromCharCode(92);

function fail(message) {
  console.error(`Mini App design check failed: ${message}`);
  process.exit(1);
}

const htmlPrefix = 'const FILES = {"/index.html":';
const htmlStart = source.indexOf(htmlPrefix);
if (htmlStart < 0) fail("cannot locate the embedded Mini App HTML template");

const stringStart = htmlStart + htmlPrefix.length;
let stringEnd = stringStart + 1;
let escaped = false;
for (; stringEnd < source.length; stringEnd++) {
  const char = source[stringEnd];
  if (escaped) {
    escaped = false;
    continue;
  }
  if (char === backslash) {
    escaped = true;
    continue;
  }
  if (char === '"') break;
}
if (stringEnd >= source.length) fail("embedded Mini App HTML string is not closed");

let html;
try {
  html = JSON.parse(source.slice(stringStart, stringEnd + 1));
} catch {
  fail("embedded Mini App HTML is not a valid JavaScript string");
}

const scriptPrefix = ',"/script.js":';
const scriptMarker = source.indexOf(scriptPrefix, stringEnd);
if (scriptMarker < 0) fail("embedded Mini App JavaScript was not found");
const scriptStringStart = scriptMarker + scriptPrefix.length;
let scriptStringEnd = scriptStringStart + 1;
escaped = false;
for (; scriptStringEnd < source.length; scriptStringEnd++) {
  const char = source[scriptStringEnd];
  if (escaped) {
    escaped = false;
    continue;
  }
  if (char === backslash) {
    escaped = true;
    continue;
  }
  if (char === '"') break;
}
if (scriptStringEnd >= source.length) fail("embedded Mini App JavaScript string is not closed");

let miniAppScript;
try {
  miniAppScript = JSON.parse(source.slice(scriptStringStart, scriptStringEnd + 1));
  new Script(miniAppScript, { filename: "miniapp-script.js" });
} catch (error) {
  fail(`embedded Mini App JavaScript has a syntax error: ${error.message}`);
}

const inlineHandlers = [...html.matchAll(/on(?:click|change|submit|input|keyup|keydown)="([^"]+)"/g)]
  .map(match => match[1].split("(")[0].trim())
  .filter(handler => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(handler));
for (const handler of new Set(inlineHandlers)) {
  if (!miniAppScript.includes(`function ${handler}(`) && !miniAppScript.includes(`async function ${handler}(`) && !miniAppScript.includes(`window.${handler} =`)) {
    fail(`inline handler ${handler} is not defined in the Mini App script`);
  }
}

const requiredIds = [
  "app",
  "tab-main",
  "tab-history",
  "tab-profile",
  "products-list",
  "payAmount",
  "user-balance"
];

for (const id of requiredIds) {
  if (!html.includes(`id="${id}"`) && !html.includes(`id='${id}'`)) {
    fail(`required interface element #${id} is missing`);
  }
}

if (!source.includes("Telegram.WebApp") || !source.includes("initData")) {
  fail("Telegram WebApp authentication integration is missing");
}

if (!source.includes("async function activateKey()")) {
  fail("key activation handler is missing");
}
if (!source.includes("/api/key/activate") || !source.includes("/api/transfers/redeem")) {
  fail("activation and balance-transfer redemption endpoints are not wired");
}

for (const guard of [
  "Array.isArray(d.withdrawals)",
  "Array.isArray(d.purchases)",
  "Array.isArray(d.sales)",
  "Array.isArray(d.transfers)",
  "Array.isArray(d.transactions)"
]) {
  if (!source.includes(guard)) fail(`missing defensive API array guard: ${guard}`);
}

const styleMarker = 'id="wts-final-design-refresh">';
const styleStart = source.indexOf(styleMarker);
if (styleStart < 0) fail("final design stylesheet was not found");

const cssStart = styleStart + styleMarker.length;
const cssEnd = source.indexOf("</style>", cssStart);
if (cssEnd < 0) fail("final design stylesheet is not closed");

const css = source.slice(cssStart, cssEnd);
for (const selector of [
  ".store-header",
  ".welcome-block",
  ".catalog-heading",
  ".product-item",
  ".balance-hero",
  ".nav"
]) {
  if (!css.includes(selector)) fail(`required design selector ${selector} is missing`);
}
if (!css.includes("padding:24px 104px 18px 20px") || !css.includes("padding:21px 88px 16px 15px")) {
  fail("welcome layout does not reserve space for the Volt mascot on mobile");
}


for (const forbidden of [
  "radial-gradient",
  "backdrop-filter:blur",
  "drop-shadow",
  "#a855f7",
  "#6366f1",
  "#8b7bff",
  "#a99cff",
  "#8c7aff"
]) {
  if (css.toLowerCase().includes(forbidden)) {
    fail(`forbidden visual token remains: ${forbidden}`);
  }
}

let depth = 0;
let quote = null;
escaped = false;
for (const char of css) {
  if (quote) {
    if (escaped) escaped = false;
    else if (char === backslash) escaped = true;
    else if (char === quote) quote = null;
    continue;
  }
  if (char === '"' || char === "'") quote = char;
  else if (char === "{") depth++;
  else if (char === "}") {
    depth--;
    if (depth < 0) fail("CSS has an unexpected closing brace");
  }
}
if (quote || depth !== 0) fail("CSS has an unclosed string or brace");

console.log("Mini App design checks passed: core screens, Telegram integration, design selectors, and CSS structure.");
