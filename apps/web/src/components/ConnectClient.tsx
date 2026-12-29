import { useState } from "react";
import { type ClientName, clients, snippets } from "../snippets";
import { Button, Card, CopyBlock, Input } from "./ui";

const GUIDE = "https://github.com/andrewinci/mcpberth#expose-it-with-cloudflare-tunnel";

/** Values typed here only fill in the snippets; they are never sent or stored. */
export function ConnectClient({ baseUrl, newToken }: { baseUrl: string; newToken?: string }) {
  const [client, setClient] = useState<ClientName>("OpenCode");
  const [pasted, setPasted] = useState("");
  const [cloudflare, setCloudflare] = useState(false);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const token = newToken ?? pasted.trim();

  const blocks = snippets({
    baseUrl,
    token: token || "YOUR_TOKEN",
    access: cloudflare
      ? {
          clientId: clientId.trim() || "CF_CLIENT_ID",
          clientSecret: clientSecret.trim() || "CF_CLIENT_SECRET",
        }
      : undefined,
  })[client];

  return (
    <Card>
      <h2 className="mb-2 font-medium">Connect a client</h2>
      {newToken ? (
        <p className="mb-3 text-sm">Your new token is already filled in below.</p>
      ) : (
        <div className="mb-3 space-y-1">
          <Input
            type="password"
            autoComplete="off"
            aria-label="Token"
            placeholder="Paste a token to fill it in, or create one above"
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
          />
          <p className="text-xs text-neutral-500">
            Existing tokens can't be shown again. What you paste stays in this browser tab.
          </p>
        </div>
      )}

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={cloudflare}
          onChange={(e) => setCloudflare(e.target.checked)}
        />
        mcpberth is behind Cloudflare Access
      </label>
      {cloudflare && (
        <div className="mt-2 space-y-2 rounded-md border border-neutral-200 p-3 text-sm dark:border-neutral-800">
          <p>LLM clients can't use the Access login page, so give them a service token:</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>In Cloudflare Zero Trust, create a service token (Access → Service Auth).</li>
            <li>
              Create an Access application for the paths <code>/mcp</code>, <code>/sse</code> and{" "}
              <code>/messages</code> with a <strong>Service Auth</strong> policy that includes it.
            </li>
            <li>Keep the rest of the hostname behind your normal Allow policy.</li>
          </ol>
          <p>
            <a href={GUIDE} target="_blank" rel="noreferrer" className="underline">
              Full tunnel setup guide
            </a>
          </p>
          <Input
            autoComplete="off"
            aria-label="Cloudflare client ID"
            placeholder="Service token client ID"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
          />
          <Input
            type="password"
            autoComplete="off"
            aria-label="Cloudflare client secret"
            placeholder="Service token client secret"
            value={clientSecret}
            onChange={(e) => setClientSecret(e.target.value)}
          />
        </div>
      )}

      <div className="my-3 flex flex-wrap gap-2">
        {clients.map((name) => (
          <Button
            key={name}
            variant={name === client ? "primary" : "outline"}
            onClick={() => setClient(name)}
          >
            {name}
          </Button>
        ))}
      </div>
      {client === "Gemini app" && (
        <div className="mb-3 space-y-1 text-sm text-neutral-500">
          <p>
            No token needed. Google requires a public https address, and currently offers custom
            apps only to adults in the US on personal accounts, in English.
          </p>
          {cloudflare && (
            <p>
              The service token above does not work with Gemini. Its Access policy must be{" "}
              <strong>Bypass</strong> for <code>/mcp</code>, <code>/.well-known/oauth-*</code>,{" "}
              <code>/oauth/register</code>, <code>/oauth/token</code> and <code>/oauth/revoke</code>
              .
            </p>
          )}
        </div>
      )}
      <div className="space-y-3">
        {blocks.map((block) => (
          <div key={`${client}/${block.label}`}>
            <p className="mb-1 text-sm">{block.label}</p>
            <CopyBlock text={block.text} />
          </div>
        ))}
      </div>
    </Card>
  );
}
