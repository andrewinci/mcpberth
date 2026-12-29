import type { CatalogEntry } from "@mcpberth/shared";
import { Callout, CopyBlock } from "./ui";

export function Unavailable({ connector }: { connector: CatalogEntry }) {
  return (
    <Callout variant="warning">
      <p>{connector.unavailable}</p>
      {connector.oauthRedirectUri && (
        <>
          <p>Register this redirect URI on the OAuth client:</p>
          <CopyBlock text={connector.oauthRedirectUri} />
        </>
      )}
      {connector.docsUrl && (
        <a href={connector.docsUrl} target="_blank" rel="noreferrer" className="underline">
          Setup guide
        </a>
      )}
    </Callout>
  );
}
