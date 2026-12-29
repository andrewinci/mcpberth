import type { CatalogEntry, Install, InstallDetail } from "@mcpberth/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import { Button, Card, ErrorText, StatusBadge, Title } from "../components/ui";
import { Unavailable } from "../components/Unavailable";

export function Connectors() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const catalog = useQuery({
    queryKey: ["catalog"],
    queryFn: () => api<CatalogEntry[]>("/api/catalog"),
  });
  const installed = useQuery({
    queryKey: ["installs"],
    queryFn: () => api<Install[]>("/api/installs"),
  });
  const install = useMutation({
    mutationFn: (connectorId: string) =>
      api<InstallDetail>("/api/installs", "POST", { connectorId }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ["installs"] });
      navigate(`/installs/${created.id}`);
    },
  });

  return (
    <>
      <Title>Connectors</Title>
      <ErrorText error={installed.error ?? catalog.error ?? install.error} />

      <h2 className="font-medium">Installed</h2>
      <Card>
        {installed.data?.length === 0 && (
          <p className="text-sm">Nothing installed yet. Pick one from the catalog below.</p>
        )}
        <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {installed.data?.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-2 py-2">
              <Link to={`/installs/${item.id}`} className="hover:underline">
                {item.displayName}
                <span className="ml-2 font-mono text-xs text-neutral-500">{item.slug}__*</span>
              </Link>
              <StatusBadge status={item.status} />
            </li>
          ))}
        </ul>
      </Card>

      <h2 className="font-medium">Catalog</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        {catalog.data?.map((connector) => (
          <Card key={connector.id}>
            <div className="text-3xl">{connector.icon}</div>
            <h3 className="mt-2 font-medium">
              {connector.name} {connector.unavailable && <StatusBadge status="unavailable" />}
            </h3>
            <p className="mb-3 text-sm text-neutral-500">{connector.description}</p>
            {connector.highlights && (
              <ul className="mb-3 list-disc space-y-1 pl-5 text-sm">
                {connector.highlights.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            )}
            {connector.unavailable ? (
              <Unavailable connector={connector} />
            ) : (
              <Button disabled={install.isPending} onClick={() => install.mutate(connector.id)}>
                Install
              </Button>
            )}
          </Card>
        ))}
      </div>
    </>
  );
}
