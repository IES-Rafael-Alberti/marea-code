import { describe, expect, it } from "vitest";

import {
  CENTER_A,
  CENTER_B,
  USER_A,
  USER_B,
  VERSION_A,
  VERSION_B,
  account,
  accountsResponse,
  controllerClient,
  deferred,
  openCenter,
} from "./governance-controller-test-support.fixture.js";

type Client = ReturnType<typeof controllerClient>;
type Credential = Awaited<ReturnType<Client["setCredential"]>>;
const PASSWORD = "student password";

function student(userId: string, state: "pending" | "active" | "disabled" = "pending") {
  return { ...account(userId), login: "student-login", role: "student" as const, state };
}

function credentialSet(userId: string = USER_A, centerId: string = CENTER_A): Credential {
  return {
    protocolVersion: "0.1",
    requestId: "request:controller",
    kind: "governance-account-credential-set",
    account: { ...student(userId, "active"), centerId, version: VERSION_B },
  };
}

async function openStudents() {
  const client = controllerClient();
  client.accounts.mockResolvedValue(accountsResponse([student(USER_A), account(USER_B)]));
  return openCenter(() => 0, client);
}

describe("governance student password controller", () => {
  it("sets only a selected student's valid password and never keeps it in state", async () => {
    const { client, controller } = await openStudents();
    await controller.setAccountPassword(PASSWORD);
    expect(controller.state.problem).toBe("invalid");

    controller.selectAccount(USER_A);
    for (const invalid of ["x".repeat(11), "x".repeat(257)]) {
      controller.selectAccount(USER_A);
      await controller.setAccountPassword(invalid);
      expect(controller.state.problem).toBe("invalid");
    }
    expect(client.setCredential).not.toHaveBeenCalled();

    client.setCredential.mockResolvedValueOnce(credentialSet());
    await controller.setAccountPassword("x".repeat(12));
    expect(client.setCredential).toHaveBeenLastCalledWith(
      { centerId: CENTER_A, userId: USER_A, password: "x".repeat(12), expectedVersion: VERSION_A },
      expect.any(AbortSignal),
    );
    expect(controller.state.accounts[0]).toMatchObject({ state: "active", version: VERSION_B });
    expect(controller.state.credentialSetFor).toBe(USER_A);
    expect(controller.state.problem).toBeNull();
    expect(JSON.stringify(controller.state)).not.toContain("x".repeat(12));

    controller.selectAccount(USER_B);
    expect(controller.state.credentialSetFor).toBeNull();
    await controller.setAccountPassword(PASSWORD);
    expect(controller.state.problem).toBe("invalid");
    expect(client.setCredential).toHaveBeenCalledOnce();
  });

  it("rejects mismatched readbacks and ignores a result for an account no longer selected", async () => {
    const { client, controller } = await openStudents();
    controller.selectAccount(USER_A);
    for (const response of [credentialSet(USER_A, CENTER_B), credentialSet(USER_B)]) {
      client.setCredential.mockResolvedValueOnce(response);
      await controller.setAccountPassword(PASSWORD);
      expect(controller.state.problem).toBe("invalid");
      expect(controller.state.credentialSetFor).toBeNull();
      expect(controller.state.accounts[0]?.state).toBe("pending");
    }

    const stale = deferred<Credential>();
    client.setCredential.mockImplementationOnce(() => stale.promise);
    const setting = controller.setAccountPassword(PASSWORD);
    controller.selectAccount(USER_B);
    stale.resolve(credentialSet());
    await setting;
    expect(controller.state.accountId).toBe(USER_B);
    expect(controller.state.credentialSetFor).toBeNull();
    expect(controller.state.accounts[0]?.state).toBe("pending");
  });

  it("forgets the saved notice when the account scope is cleared", async () => {
    const { controller } = await openStudents();
    controller.selectAccount(USER_A);
    await controller.setAccountPassword(PASSWORD);
    expect(controller.state.credentialSetFor).toBe(USER_A);
    await controller.selectCenter(CENTER_B);
    expect(controller.state.credentialSetFor).toBeNull();
  });
});
