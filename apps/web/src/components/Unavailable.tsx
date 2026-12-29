import type { CatalogEntry } from "@mcpberth/shared";
import { CopyBlock } from "./ui";

export function Unavailable({ connector }: { connector: CatalogEntry }) {
  return (
    <div className="space-y-2 rounded-md bg-amber-100 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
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
    </div>
  );
}
