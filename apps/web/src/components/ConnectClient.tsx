import { useState } from "react";
import { type ClientName, clients, snippets } from "../snippets";
import { Callout, Card, Checkbox, CopyBlock, Input, Segmented } from "./ui";

const GUIDE = "https://github.com/andrewinci/mcpberth#expose-it-with-cloudflare-tunnel";

const clientOptions = clients.map((name) => [name, name] as const);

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
    <Card title="Connect a client">
      <div className="space-y-4">
        {newToken ? (
          <p className="text-sm">Your new token is already filled in below.</p>
        ) : (
          <div className="space-y-1">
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
          <Checkbox checked={cloudflare} onChange={(e) => setCloudflare(e.target.checked)} />
          mcpberth is behind Cloudflare Access
        </label>
        {cloudflare && (
          <Callout>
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
          </Callout>
        )}

        <Segmented label="Client" value={client} options={clientOptions} onChange={setClient} />
        <div className="space-y-3">
          {blocks.map((block) => (
            <div key={`${client}/${block.label}`}>
              <p className="mb-1 text-sm">{block.label}</p>
              <CopyBlock text={block.text} />
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}
