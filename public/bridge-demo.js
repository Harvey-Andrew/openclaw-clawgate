(function attachOpenClawDemoBridge() {
  const sharedSecret = "openclaw-demo-bridge::local-dev-only";
  const encoder = new TextEncoder();

  async function sha256Hex(value) {
    const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  async function hmacHex(value) {
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(sharedSecret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
    return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  window.openClawBridge = {
    prettyName: "OPENCLAW DEV DEMO SIGNER",
    async solve(challenge) {
      await new Promise((resolve) => window.setTimeout(resolve, 320));
      const decodedMinute = atob(challenge.minuteToken);
      const response = (await sha256Hex(`${decodedMinute}:${challenge.nonce}`)).slice(0, 4);
      const signature = await hmacHex(`OPENCLAW-DEMO:${response}:${challenge.nonce}:${challenge.challengeId}`);
      return {
        agentId: "OPENCLAW-DEMO",
        response,
        signature,
      };
    },
  };
})();
