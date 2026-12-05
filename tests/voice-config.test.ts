import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { GET } from "../src/app/api/voice/session/route";

const names = ["OPENAI_VOICE_API_KEY", "OPENAI_API_KEY", "LLM_API_KEY", "LLM_BASE_URL", "OPENROUTER_API_KEY"] as const;
const original = new Map(names.map(name => [name, process.env[name]]));
const credential = "isolated-credential-not-for-provider-use";
beforeEach(() => {
  process.env.OPENAI_VOICE_API_KEY = "";
  process.env.OPENAI_API_KEY = "";
  process.env.OPENROUTER_API_KEY = "";
  process.env.LLM_API_KEY = credential;
  process.env.LLM_BASE_URL = "https://api.openai.com/v1";
});
after(() => {
  for (const [name, value] of original) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

test("voice availability accepts the existing official OpenAI text credential without exposing it", async () => {
  const response = await GET(new Request("http://localhost/api/voice/session"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.equal(body.available, true);
  assert.equal(JSON.stringify(body).includes(credential), false);
});

test("third-party, lookalike, and insecure text endpoints cannot unlock OpenAI voice with their credentials", async () => {
  for (const base of ["https://openrouter.ai/api/v1", "https://gateway.example/v1", "https://api.openai.com.example/v1", "http://api.openai.com/v1"]) {
    process.env.LLM_BASE_URL = base;
    const response = await GET(new Request("http://localhost/api/voice/session"));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.available, false, base);
    assert.match(body.error, /not configured/);
    assert.equal(JSON.stringify(body).includes(credential), false);
  }
});

test("an explicit OpenAI voice credential still enables voice alongside a third-party text model", async () => {
  process.env.LLM_BASE_URL = "https://openrouter.ai/api/v1";
  process.env.OPENAI_VOICE_API_KEY = credential;
  const response = await GET(new Request("http://localhost/api/voice/session"));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).available, true);
});

test("an OpenRouter-only credential is never reused even with an incorrect OpenAI text URL", async () => {
  delete process.env.LLM_API_KEY;
  process.env.OPENROUTER_API_KEY = credential;
  const response = await GET(new Request("http://localhost/api/voice/session"));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).available, false);
});
