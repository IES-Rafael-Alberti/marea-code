import { describe, expect, it, vi } from "vitest";

import { noPause } from "./problem-bundle.fixture.js";
import {
  CREDENTIAL_SECTIONS,
  isSecretName,
  REDACTED,
  REDACTION_STEP,
  redactJson,
  redactJsonInSteps,
  redactJsonText,
  redactText,
  redactTextInSteps,
} from "./redaction.js";

describe("secret names", () => {
  it.each([
    "password",
    "PASSWORD",
    "MAREA_TOKEN_",
    "API__KEY",
    "-key",
    "db_password",
    "OPENROUTER_API_KEY",
    "OPENAI_KEY",
    "idempotencyKey",
    "apiKey",
    "api-key",
    "apikey",
    "privateKey",
    "client_secret",
    "MAREA_TOKEN",
    "refreshToken",
    "sessionCookie",
    "secureDashboardCookie",
    "Authorization",
    "basicAuth",
    "session",
    "credentials",
    "key",
    "pwd",
    "passwd",
    "signing.key",
    "credential",
  ])("treats %s as a secret", (name) => {
    expect(isSecretName(name)).toBe(true);
  });

  it.each([
    "MONKEY",
    "monkey",
    "TOKENS",
    "inputTokens",
    "keyboard",
    "tokenCount",
    "sessionId",
    "passwordHint_length",
    "author",
    "",
    "_",
  ])("keeps %s", (name) => {
    expect(isSecretName(name)).toBe(false);
  });
});

const huge = 2 * 1_048_576;

describe("secret removal from text", () => {
  it("removes credentials of authorization and cookie headers, whatever their shape", () => {
    expect(REDACTED).toBe("[REDACTED]");
    expect(redactText("Authorization: Bearer abcdefghij")).toBe("Authorization: Bearer [REDACTED]");
    expect(redactText("authorization: bearer abcdefghij")).toBe("authorization: bearer [REDACTED]");
    // Anything after the credential goes with it: only a scheme and the credential keep the scheme.
    expect(redactText("Authorization: Bearer abcdefghij next")).toBe("Authorization: [REDACTED]");
    expect(redactText("token: Bearer [REDACTED] x")).toBe("token: [REDACTED]");
    expect(redactText(`Authorization:${" ".repeat(20)}Bearer${" ".repeat(20)}abc`)).toBe(
      `Authorization:${" ".repeat(20)}Bearer${" ".repeat(20)}[REDACTED]`,
    );
    expect(redactText("proxy-authorization:Basic dXNlcjpwYXNz")).toBe(
      "proxy-authorization:Basic [REDACTED]",
    );
    expect(redactText("Authorization: Token abc")).toBe("Authorization: Token [REDACTED]");
    expect(redactText("authorization = opaque, x")).toBe("authorization = [REDACTED], x");
    expect(redactText("Cookie: a=b; session=c\nnext")).toBe("Cookie: [REDACTED]\nnext");
    expect(redactText("Set-Cookie:id=1")).toBe("Set-Cookie:[REDACTED]");
  });

  it("removes any credential word after Bearer or Basic but keeps prose", () => {
    expect(redactText("sent Bearer abc.DEF_1+/=~-x and")).toBe("sent Bearer [REDACTED] and");
    expect(redactText("basic dXNlcjpw0")).toBe("basic [REDACTED]");
    expect(redactText("Bearer\tleaked-token")).toBe("Bearer\t[REDACTED]");
    expect(redactText("Bearer abcdefgh")).toBe("Bearer [REDACTED]");
    expect(redactText("the bearer of bad news, a basic idea")).toBe(
      "the bearer of bad news, a basic idea",
    );
    expect(redactText("Bearer abcdefg")).toBe("Bearer abcdefg");
    expect(redactText("Bearer")).toBe("Bearer");
    expect(redactText("Bearer                 abcdefghij")).toBe(
      "Bearer                 [REDACTED]",
    );
  });

  it("removes provider keys", () => {
    expect(redactText("key sk-or-v1-abcdef12 and sk-abcdefg")).toBe(
      "key [REDACTED] and sk-abcdefg",
    );
    expect(redactText("xsk-abcdefgh12")).toBe("xsk-abcdefgh12");
  });

  it("removes whatever is assigned to a secret-named variable or field", () => {
    expect(
      redactText(
        "OPENROUTER_API_KEY=abc MAREA_TOKEN=t&x=1 db_password=p'q client_secret=s\"x PASSWORD=z",
      ),
    ).toBe(
      "OPENROUTER_API_KEY=[REDACTED] MAREA_TOKEN=[REDACTED]&x=1 db_password=[REDACTED]'q client_secret=[REDACTED]\"x PASSWORD=[REDACTED]",
    );
    expect(redactText("OPENAI_KEY=12345 next=1")).toBe("OPENAI_KEY=[REDACTED] next=1");
    expect(redactText('PASSWORD="two words" next')).toBe('PASSWORD="[REDACTED]" next');
    expect(redactText('PASSWORD="never closed')).toBe('PASSWORD="[REDACTED]');
    expect(redactText("password: 'x y', ok")).toBe("password: '[REDACTED]', ok");
    expect(redactText("password: 'open\nnext")).toBe("password: '[REDACTED]\nnext");
    expect(redactText("password: correct horse battery\nnext")).toBe("password: [REDACTED]\nnext");
    expect(redactText("password: hunter 2  ; ok")).toBe("password: [REDACTED]  ; ok");
    expect(redactText('{"api_key":"x\\"y","model":"m"}')).toBe(
      '{"api_key":"[REDACTED]","model":"m"}',
    );
    expect(redactText('{"api_key": 12345, "on": true}')).toBe(
      '{"api_key": [REDACTED], "on": true}',
    );
    expect(redactText('{"secureDashboardCookie": true, "token": null}')).toBe(
      '{"secureDashboardCookie": true, "token": null}',
    );
    expect(redactText("{'token': 'abc'}")).toBe("{'token': '[REDACTED]'}");
    expect(redactText('env API_KEY=\\"abc def\\" end')).toBe('env API_KEY=\\"[REDACTED]\\" end');
    expect(redactText('{\\"apiKey\\":\\"abc\\",\\"model\\":\\"m\\"}')).toBe(
      '{\\"apiKey\\":\\"[REDACTED]\\",\\"model\\":\\"m\\"}',
    );
    expect(redactText('API_KEY=\\"open')).toBe('API_KEY=\\"[REDACTED]');
    expect(redactText('API_KEY=\\"')).toBe('API_KEY=\\"[REDACTED]');
    expect(redactText("?token=abc;x=1,y")).toBe("?token=[REDACTED];x=1,y");
    expect(redactText("token: Bearer abcdefghij")).toBe("token: [REDACTED]");
    expect(redactText("TOKENS=3 MONKEY=banana model: gpt")).toBe(
      "TOKENS=3 MONKEY=banana model: gpt",
    );
    expect(redactText("Note: 10:30 and http://host:80")).toBe("Note: 10:30 and http://host:80");
    expect(redactText("a.token=x")).toBe("a.token=[REDACTED]");
    // A name inside a value already removed stays removed with it; one just after it is redacted.
    expect(redactText('password="a token=b" next')).toBe('password="[REDACTED]" next');
    expect(redactText('password="x"token=y')).toBe('password="[REDACTED]"token=[REDACTED]');
  });

  it("finds a name after dashes, dots or optional chaining", () => {
    expect(redactText("run --password=x; ls")).toBe("run --password=[REDACTED]; ls");
    expect(redactText("-token=x")).toBe("-token=[REDACTED]");
    expect(redactText(".token=x")).toBe(".token=[REDACTED]");
    expect(redactText("user?.password: x")).toBe("user?.password: [REDACTED]");
    expect(redactText("password=a --token=b")).toBe("password=[REDACTED] --token=[REDACTED]");
    expect(redactText("my-app.password=x")).toBe("my-app.password=[REDACTED]");
    expect(redactText("a--b..token=x")).toBe("a--b..token=[REDACTED]");
    // A segment of a longer name is not a name of its own.
    expect(redactText("my-token.id=x")).toBe("my-token.id=x");
    expect(redactText(`${"a-".repeat(70)}token=x`)).toBe(`${"a-".repeat(70)}token=x`);
  });

  it("reads a run that starts with a digit as one name, judged by its last segment", () => {
    expect(redactText("9-token=abc")).toBe("9-token=[REDACTED]");
    expect(redactText("2fa-secret=abc")).toBe("2fa-secret=[REDACTED]");
    expect(redactText("0.password: x")).toBe("0.password: [REDACTED]");
    expect(redactText("10.0.0.5.token=abc")).toBe("10.0.0.5.token=[REDACTED]");
    expect(redactText("12:00:01.password=x")).toBe("12:00:01.password=[REDACTED]");
    expect(redactText("token-2=abc")).toBe("token-2=abc");
    expect(redactText("a9-token=abc")).toBe("a9-token=[REDACTED]");
    // Inside a value, only a name starting with a letter ends it.
    expect(redactText("password: my pass 12:00 next")).toBe("password: [REDACTED]");
    expect(redactText("password: a 9-token=b")).toBe("password: [REDACTED]");
    expect(redactText("password: a b-token=c")).toBe("password: [REDACTED] b-token=[REDACTED]");
  });

  it("finds an escaped key right after a literal escape", () => {
    expect(redactText('{\\n\\t\\"token\\": \\"abc\\"}')).toBe(
      '{\\n\\t\\"token\\": \\"[REDACTED]\\"}',
    );
    expect(redactText("x'token': 'abc'")).toBe("x'token': '[REDACTED]'");
  });

  it("keeps brackets inside a bare value and leaves out the closers of the text around it", () => {
    expect(redactText("password=(secret), next")).toBe("password=[REDACTED], next");
    expect(redactText("password=<abc>; next")).toBe("password=[REDACTED]; next");
    expect(redactText("password=a|b(c){d}<e>[f]")).toBe("password=[REDACTED]");
    expect(redactText("{token: abc}")).toBe("{token: [REDACTED]}");
    expect(redactText("f(password=x)")).toBe("f(password=[REDACTED])");
    expect(redactText("[token=a]")).toBe("[token=[REDACTED]]");
    expect(redactText("g({token: (a)})")).toBe("g({token: [REDACTED]})");
    expect(redactText("token=x}])")).toBe("token=[REDACTED]}])");
    expect(redactText("password=(a))")).toBe("password=[REDACTED])");
    expect(redactText("{token:null}")).toBe("{token:null}");
    expect(redactText("password=a&b=c")).toBe("password=[REDACTED]&b=c");
    // A quoted value keeps whatever it holds, closers included.
    expect(redactText('password="abc)')).toBe('password="[REDACTED]');
    expect(redactText("password='abc)")).toBe("password='[REDACTED]");
    expect(redactText('API_KEY=\\"abc)')).toBe('API_KEY=\\"[REDACTED]');
    expect(redactText("token=a)}]")).toBe("token=[REDACTED])}]");
    expect(redactText("token=(a)}")).toBe("token=[REDACTED]}");
  });

  it("leaves out the spaces before the closers of the text around a bare value", () => {
    expect(redactText("{ token: abc }")).toBe("{ token: [REDACTED] }");
    expect(redactText("{ token: a b\t} ]")).toBe("{ token: [REDACTED]\t} ]");
    expect(redactText("{ enabled_key: true }")).toBe("{ enabled_key: true }");
    expect(redactText("{ authorization: Bearer [REDACTED] }")).toBe(
      "{ authorization: Bearer [REDACTED] }",
    );
    expect(redactText("f( password=(a b) )")).toBe("f( password=[REDACTED] )");
  });

  it("leaves a name that is part of a longer word, or too long to be one", () => {
    expect(redactText("xx-password=abc")).toBe("xx-password=[REDACTED]");
    expect(redactText(`${"a".repeat(129)}_token=abc`)).toBe(`${"a".repeat(129)}_token=abc`);
    expect(redactText(`${"a".repeat(122)}_token=abc`)).toBe(`${"a".repeat(122)}_token=[REDACTED]`);
    expect(redactText("token=                 abc")).toBe("token=                 [REDACTED]");
    expect(redactText("token                 :\t\t abc")).toBe(
      "token                 :\t\t [REDACTED]",
    );
    expect(redactText("token \n= abc")).toBe("token \n= abc");
  });

  // Linear time is told by growth, not by a fixed limit that a slow or instrumented run can miss:
  // four times the input takes about four times as long, and a quadratic pass sixteen.
  it.each([
    (n: number) => "a".repeat(n),
    (n: number) => `${"a".repeat(n)}=`,
    (n: number) => "a=".repeat(n / 2),
    (n: number) => "a:".repeat(n / 2),
    (n: number) => `token=${"a ".repeat(n / 2)}`,
    (n: number) => `token="${"a".repeat(n)}`,
    (n: number) => `token=\\"${"a".repeat(n)}`,
    (n: number) => '"'.repeat(n),
    (n: number) => '\\"'.repeat(n / 2),
    (n: number) => "'".repeat(n),
    (n: number) => " ".repeat(n),
    (n: number) => `token=a${" ".repeat(n)}x=`,
    (n: number) => `Bearer ${"a".repeat(n)}`,
    (n: number) => `sk-${"a".repeat(n)}`,
    (n: number) => "sk-".repeat(n / 3),
    (n: number) => "Authorization: ".repeat(n / 15),
    (n: number) => "Cookie:".repeat(n / 7),
    (n: number) => "aA".repeat(n / 2),
    (n: number) => `token=${" ".repeat(n)}x`,
    (n: number) => `token${" ".repeat(n)}`,
    (n: number) => "token ".repeat(n / 6),
    (n: number) => `Bearer${" ".repeat(n)}`,
    (n: number) => `Authorization:${" ".repeat(n)}`,
    (n: number) => `Authorization: Bearer${" ".repeat(n)}`,
    (n: number) => `Cookie:${" ".repeat(n)}`,
    (n: number) => `password: a${" ".repeat(n)}b`,
    (n: number) => `password: a${" ".repeat(n)}next=`,
    (n: number) => "a-".repeat(n / 2),
    (n: number) => `${"a-".repeat(60)}${" ".repeat(n)}`,
    (n: number) => `token=${")".repeat(n)}`,
    (n: number) => `token=${"(".repeat(n)}`,
    (n: number) => `--${"-".repeat(n)}token=x`,
    (n: number) => `a${"-".repeat(n)}`,
    (n: number) => "a-".repeat(8 * n),
    (n: number) => "a.".repeat(8 * n),
    (n: number) => "a--".repeat(n / 3),
    (n: number) => "9-".repeat(8 * n),
    (n: number) => "1.".repeat(8 * n),
    (n: number) => "1:".repeat(n / 2),
    (n: number) => `password: a${" 9".repeat(n / 2)}`,
    (n: number) => `{ token: a${" ".repeat(n)}}`,
  ])("takes linear time on huge single tokens (%#)", { timeout: 120_000 }, (text) => {
    const timed = (size: number) => {
      const input = text(size);
      const started = performance.now();
      redactText(input);
      return performance.now() - started;
    };
    const small = timed(huge / 4);
    // The margin absorbs pauses that do not grow with the input, such as garbage collection.
    expect(timed(huge)).toBeLessThan(8 * small + 250);
  });
});

describe("secret removal from JSON", () => {
  it("blanks fields named like secrets, keeping booleans and null, and redacts other text", () => {
    expect(
      redactJson({
        apiKey: "k",
        Authorization: ["a", { nested: "b" }],
        sessionCookie: true,
        refreshToken: 5,
        clientSecret: null,
        password: { value: "p", on: false },
        inputTokens: 10,
        monkey: "banana",
        note: "Bearer abc-12345",
        list: ["sk-abcdefgh12", 1, null, false],
      }),
    ).toEqual({
      apiKey: REDACTED,
      Authorization: [REDACTED, { nested: REDACTED }],
      sessionCookie: true,
      refreshToken: REDACTED,
      clientSecret: null,
      password: { value: REDACTED, on: false },
      inputTokens: 10,
      monkey: "banana",
      note: `Bearer ${REDACTED}`,
      list: [REDACTED, 1, null, false],
    });
    expect(redactJson("plain")).toBe("plain");
    expect(redactJson(3)).toBe(3);
    expect(redactJson(null)).toBeNull();
  });

  it("redacts a JSON document field by field and falls back to text", async () => {
    const report = JSON.stringify({
      env: 'API_KEY="abc" PATH=/bin',
      headers: { authorization: "Bearer x" },
      message: "no va",
    });
    const redacted = await redactJsonText(report, noPause);
    expect(JSON.parse(redacted)).toEqual({
      env: `API_KEY="${REDACTED}" PATH=/bin`,
      headers: { authorization: REDACTED },
      message: "no va",
    });
    expect(redacted).not.toContain("abc");
    expect(await redactJsonText('{"broken": "API_KEY=\\"abc\\"', noPause)).toBe(
      '{"broken": "API_KEY=\\"[REDACTED]\\"',
    );
  });

  it("blanks whole credential sections while keeping their shape", () => {
    expect([...CREDENTIAL_SECTIONS]).toEqual([
      "connections",
      "identityConnections",
      "observability",
      "telemetry",
    ]);
    expect(
      redactJson(
        {
          connections: { openrouter: { endpoint: "https://x", region: "eu" } },
          identityConnections: [{ clientId: "c" }],
          observability: { enabled: true, host: "h" },
          telemetry: { port: 1 },
          administrators: ["user:a"],
        },
        CREDENTIAL_SECTIONS,
      ),
    ).toEqual({
      connections: { openrouter: { endpoint: REDACTED, region: REDACTED } },
      identityConnections: [{ clientId: REDACTED }],
      observability: { enabled: true, host: REDACTED },
      telemetry: { port: REDACTED },
      administrators: ["user:a"],
    });
    expect(redactJson({ connections: { a: "b" } })).toEqual({ connections: { a: "b" } });
  });
});

describe("secret removal in steps", () => {
  it("redacts whole lines a step at a time, with the same result", async () => {
    expect(REDACTION_STEP).toBe(65_536);
    const pause = vi.fn(() => Promise.resolve());
    const text = "token=abc\nfine\npassword: x y\nBearer abcdefghij\nlast token=z";
    expect(await redactTextInSteps(text, pause, 1)).toBe(redactText(text));
    // A step ends at the first line break after `step` characters: here, after each line.
    expect(pause).toHaveBeenCalledTimes(5);
    pause.mockClear();
    expect(await redactTextInSteps(text, pause, 10)).toBe(redactText(text));
    expect(pause).toHaveBeenCalledTimes(4);
    pause.mockClear();
    expect(await redactTextInSteps(text, pause)).toBe(redactText(text));
    expect(await redactTextInSteps("", pause)).toBe("");
    expect(pause).toHaveBeenCalledTimes(1);
    const long = "x token=abc\n".repeat(20_000);
    pause.mockClear();
    expect(await redactTextInSteps(long, pause)).toBe(redactText(long));
    // 240,000 characters in steps of a little over 65,536.
    expect(pause).toHaveBeenCalledTimes(4);
  });

  it("redacts JSON values with a pause before each array item and text step", async () => {
    const pause = vi.fn(() => Promise.resolve());
    // Parsed, so that `__proto__` is an own field as in any JSON document.
    const value = JSON.parse(
      JSON.stringify({
        apiKey: "k",
        cookieSession: 5,
        events: [{ text: "token=abc" }, "Bearer abcdefghij", 3, null, true],
        nested: { ok: false, list: [] },
      }).replace(/\}$/u, ',"__proto__":"kept as a field"}'),
    ) as object;
    const redacted = await redactJsonInSteps(value, pause);
    expect(redacted).toEqual(redactJson(value));
    expect(Object.getPrototypeOf(redacted)).toBe(Object.prototype);
    // Five items, and one step for each of the texts "token=abc", "Bearer …" and "kept …".
    expect(pause).toHaveBeenCalledTimes(8);
    expect(await redactJsonInSteps("plain", noPause)).toBe("plain");
    expect(await redactJsonInSteps(7, noPause)).toBe(7);
    expect(await redactJsonInSteps(null, noPause)).toBeNull();
  });

  it("parses a JSON document in one step and redacts it in several", async () => {
    const pause = vi.fn(() => Promise.resolve());
    expect(await redactJsonText('{"a":["token=x","y"]}', pause)).toBe(
      '{"a":["token=[REDACTED]","y"]}',
    );
    expect(pause).toHaveBeenCalledTimes(4);
  });
});
