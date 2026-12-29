import type { Install, Me } from "@mcpberth/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { Button, Card, CopyBlock, ErrorText, StatusBadge, Title } from "../components/ui";
import { snippets } from "../snippets";

export function Dashboard({ me }: { me: Me }) {
  const installs = useQuery({
    queryKey: ["installs"],
    queryFn: () => api<Install[]>("/api/installs"),
  });
  const configs = snippets(me.baseUrl);
  const [client, setClient] = useState<keyof typeof configs>("Claude Desktop");

  return (
    <>
      <Title>Dashboard</Title>
      <Card>
        <h2 className="mb-2 font-medium">Your MCP endpoint</h2>
        <CopyBlock text={`${me.baseUrl}/mcp`} />
        <p className="mt-2 text-sm text-neutral-500">
          Authenticate with a{" "}
          <Link to="/tokens" className="underline">
            token
          </Link>
          . Older clients can use {me.baseUrl}/sse.
        </p>
        <div className="my-3 flex flex-wrap gap-2">
          {(Object.keys(configs) as (keyof typeof configs)[]).map((name) => (
            <Button
              key={name}
              variant={name === client ? "primary" : "outline"}
              onClick={() => setClient(name)}
            >
              {name}
            </Button>
          ))}
        </div>
        <CopyBlock text={configs[client]} />
      </Card>
      <Card>
        <h2 className="mb-2 font-medium">Installed connectors</h2>
        <ErrorText error={installs.error} />
        {installs.data?.length === 0 && (
          <p className="text-sm">
            Nothing yet. Browse the{" "}
            <Link to="/catalog" className="underline">
              catalog
            </Link>
            .
          </p>
        )}
        <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {installs.data?.map((install) => (
            <li key={install.id} className="flex items-center justify-between gap-2 py-2">
              <Link to={`/installs/${install.id}`} className="hover:underline">
                {install.displayName}
                <span className="ml-2 font-mono text-xs text-neutral-500">{install.slug}__*</span>
              </Link>
              <StatusBadge status={install.status} />
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
