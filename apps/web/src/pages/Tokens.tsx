import type { CreatedToken, Me, Token } from "@mcpberth/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api";
import { ConnectClient } from "../components/ConnectClient";
import { Button, Card, CopyBlock, ErrorText, Input, Title } from "../components/ui";

export function Tokens({ me }: { me: Me }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const tokens = useQuery({ queryKey: ["tokens"], queryFn: () => api<Token[]>("/api/tokens") });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["tokens"] });
  const create = useMutation({
    mutationFn: () => api<CreatedToken>("/api/tokens", "POST", { name }),
    onSuccess: () => {
      setName("");
      return invalidate();
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/api/tokens/${id}`, "DELETE"),
    onSuccess: invalidate,
  });

  return (
    <>
      <Title>Tokens</Title>
      <Card>
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate();
          }}
        >
          <Input
            required
            placeholder="Token name, e.g. Claude on my laptop"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Button type="submit" disabled={create.isPending}>
            Create
          </Button>
        </form>
        <ErrorText error={create.error} />
        {create.data && (
          <div className="mt-4 space-y-2 text-sm">
            <p className="font-medium">Copy this now. It will not be shown again.</p>
            <CopyBlock text={create.data.token} />
          </div>
        )}
      </Card>
      <ConnectClient baseUrl={me.baseUrl} newToken={create.data?.token} />
      <Card>
        <h2 className="mb-2 font-medium">Your tokens</h2>
        <ErrorText error={tokens.error ?? revoke.error} />
        {tokens.data?.length === 0 && <p className="text-sm">No tokens yet.</p>}
        <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {tokens.data?.map((token) => (
            <li key={token.id} className="flex items-center justify-between gap-2 py-2">
              <div>
                {token.name}{" "}
                {token.app ? (
                  <span className="text-xs text-neutral-500">connected app</span>
                ) : (
                  <code className="text-xs text-neutral-500">{token.prefix}…</code>
                )}
                <p className="text-xs text-neutral-500">
                  Last used:{" "}
                  {token.lastUsedAt ? new Date(token.lastUsedAt).toLocaleString() : "never"}
                </p>
              </div>
              <Button
                variant="danger"
                onClick={() => confirm(`Revoke ${token.name}?`) && revoke.mutate(token.id)}
              >
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
