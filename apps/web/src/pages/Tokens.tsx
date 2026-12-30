import type { CreatedToken, Me, Token } from "@mcpberth/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api";
import { ConnectClient } from "../components/ConnectClient";
import {
  Button,
  Callout,
  Card,
  CopyBlock,
  Empty,
  ErrorText,
  Input,
  Loading,
  PageHeader,
} from "../components/ui";

export function Tokens({ me }: { me: Me }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [expiry, setExpiry] = useState("90");
  const tokens = useQuery({ queryKey: ["tokens"], queryFn: () => api<Token[]>("/api/tokens") });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["tokens"] });
  const create = useMutation({
    mutationFn: () =>
      api<CreatedToken>("/api/tokens", "POST", {
        name,
        expiresInDays: expiry === "never" ? null : Number(expiry),
      }),
    onSuccess: () => {
      setName("");
      return invalidate();
    },
  });
  const signOutAll = useMutation({
    mutationFn: () => api("/auth/logout-all", "POST"),
    onSuccess: () => window.location.assign("/"),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/api/tokens/${id}`, "DELETE"),
    onSuccess: invalidate,
  });

  return (
    <>
      <PageHeader
        title="Tokens"
        description="A token lets an LLM client call your MCP endpoint as you."
      />
      <Card title="Create a token">
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate();
          }}
        >
          <Input
            required
            aria-label="Token name"
            placeholder="Token name, e.g. Claude on my laptop"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <select
            aria-label="Expires"
            className="min-h-10 rounded-md border border-neutral-300 bg-white px-2 text-base sm:min-h-9 sm:text-sm dark:border-neutral-700 dark:bg-neutral-900"
            value={expiry}
            onChange={(e) => setExpiry(e.target.value)}
          >
            <option value="30">30 days</option>
            <option value="90">90 days</option>
            <option value="365">1 year</option>
            <option value="never">Never expires</option>
          </select>
          <Button type="submit" className="sm:shrink-0" disabled={create.isPending}>
            Create
          </Button>
        </form>
        <ErrorText error={create.error} />
        {create.data && (
          <div className="mt-4">
            <Callout variant="warning">
              <p className="font-medium">Copy this now. It will not be shown again.</p>
              <CopyBlock text={create.data.token} />
            </Callout>
          </div>
        )}
      </Card>
      <ConnectClient baseUrl={me.baseUrl} newToken={create.data?.token} />
      <Card title="Your tokens">
        <ErrorText error={tokens.error ?? revoke.error} />
        {tokens.isPending && <Loading />}
        {tokens.data?.length === 0 && <Empty>No tokens yet.</Empty>}
        <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {tokens.data?.map((token) => (
            <li key={token.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <span className="truncate font-medium">{token.name}</span>
                  <code className="text-xs text-neutral-500">{token.prefix}…</code>
                </p>
                <p className="text-xs text-neutral-500">
                  Created {new Date(token.createdAt).toLocaleDateString()} · last used{" "}
                  {token.lastUsedAt ? new Date(token.lastUsedAt).toLocaleString() : "never"}
                  {" · "}
                  {!token.expiresAt
                    ? "never expires"
                    : token.expiresAt <= Date.now()
                      ? "expired"
                      : `expires ${new Date(token.expiresAt).toLocaleDateString()}`}
                </p>
              </div>
              <Button
                variant="danger"
                className="shrink-0"
                disabled={revoke.isPending}
                onClick={() => confirm(`Revoke ${token.name}?`) && revoke.mutate(token.id)}
              >
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      </Card>
      <Card
        title="Web sessions"
        description="Sign out of this page on every browser and device. Tokens keep working."
      >
        <ErrorText error={signOutAll.error} />
        <Button
          variant="danger"
          disabled={signOutAll.isPending}
          onClick={() => confirm("Sign out everywhere?") && signOutAll.mutate()}
        >
          Sign out everywhere
        </Button>
      </Card>
    </>
  );
}
