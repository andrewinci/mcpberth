import type { CatalogEntry, InstallDetail } from "@mcpberth/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { Button, Card, ErrorText, StatusBadge, Title } from "../components/ui";
import { Unavailable } from "../components/Unavailable";

export function Catalog() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const catalog = useQuery({
    queryKey: ["catalog"],
    queryFn: () => api<CatalogEntry[]>("/api/catalog"),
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
      <Title>Catalog</Title>
      <ErrorText error={catalog.error ?? install.error} />
      <div className="grid gap-4 sm:grid-cols-2">
        {catalog.data?.map((connector) => (
          <Card key={connector.id}>
            <div className="text-3xl">{connector.icon}</div>
            <h2 className="mt-2 font-medium">
              {connector.name} {connector.unavailable && <StatusBadge status="unavailable" />}
            </h2>
            <p className="mb-3 text-sm text-neutral-500">{connector.description}</p>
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
