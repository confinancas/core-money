import { describe, expect, it } from "vitest";
import { endpointAceito } from "../../../src/worker/push/endpoint";

describe("endpointAceito", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ])("aceita %s", (e) => expect(endpointAceito(e)).toBe(true));

  it.each([
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://evil.example.com/push",
    "https://fcm.googleapis.com.evil.com/x",
    "https://web.push.apple.com.evil.com/x",
    "https://notpush.apple.com/x",
    "https://usuario:senha@fcm.googleapis.com/x",
    "https://fcm.googleapis.com:8443/x",
    "https://127.0.0.1/x",
    "nao-e-url",
    42,
    undefined,
  ])("recusa %s", (e) => expect(endpointAceito(e)).toBe(false));
});
