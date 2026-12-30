import {
  categoryLabels,
  type CatalogEntry,
  type ConnectorCategory,
  type Install,
  type InstallDetail,
} from "@mcpberth/shared";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import {
  Button,
  Card,
  Empty,
  ErrorText,
  Loading,
  PageHeader,
  Segmented,
  StatusBadge,
} from "../components/ui";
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
  const [filter, setFilter] = useState<ConnectorCategory | "all">("all");
  const categories = (Object.keys(categoryLabels) as ConnectorCategory[]).filter((category) =>
    catalog.data?.some((connector) => connector.category === category),
  );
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
      <PageHeader
        title="Connectors"
        description="Each install adds its tools to your MCP endpoint."
      />
      <ErrorText error={installed.error ?? catalog.error ?? install.error} />

      <Card title="Installed">
        {installed.isPending && <Loading />}
        {installed.data?.length === 0 && (
          <Empty>Nothing installed yet. Pick one from the catalog below.</Empty>
        )}
        <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {installed.data?.map((item) => (
            <li key={item.id}>
              <Link
                to={`/installs/${item.id}`}
                className="-mx-2 flex items-center justify-between gap-3 rounded-md px-2 py-3 hover:bg-neutral-50 dark:hover:bg-neutral-800/60"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">{item.displayName}</span>
                  <span className="block truncate font-mono text-xs text-neutral-500">
                    {item.slug}__*
                  </span>
                </span>
                <StatusBadge status={item.status} />
              </Link>
            </li>
          ))}
        </ul>
      </Card>

      <h2 className="pt-2 font-medium">Catalog</h2>
      <Segmented
        label="Category"
        value={filter}
        options={[
          ["all", "All"] as const,
          ...categories.map((category) => [category, categoryLabels[category]] as const),
        ]}
        onChange={setFilter}
      />
      {catalog.isPending && <Loading />}
      {categories
        .filter((category) => filter === "all" || filter === category)
        .map((category) => (
          <section key={category} className="space-y-3">
            <h3 className="text-sm font-medium text-neutral-500">{categoryLabels[category]}</h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {catalog.data
                ?.filter((c) => c.category === category)
                .map((connector) => (
                  <Card key={connector.id} className="flex flex-col">
                    <div className="flex items-start gap-3">
                      <span className="text-3xl leading-none" aria-hidden>
                        {connector.icon}
                      </span>
                      <div className="min-w-0 flex-1">
                        <h3 className="flex flex-wrap items-center gap-2 font-medium">
                          {connector.name}
                          {connector.unavailable && <StatusBadge status="unavailable" />}
                        </h3>
                        <p className="mt-0.5 text-sm text-neutral-500">{connector.description}</p>
                      </div>
                    </div>
                    {connector.highlights && (
                      <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">
                        {connector.highlights.map((point) => (
                          <li key={point}>{point}</li>
                        ))}
                      </ul>
                    )}
                    <div className="mt-4 flex-1" />
                    {connector.unavailable ? (
                      <Unavailable connector={connector} />
                    ) : (
                      <Button
                        className="w-full sm:w-auto sm:self-start"
                        disabled={install.isPending}
                        onClick={() => install.mutate(connector.id)}
                      >
                        Install
                      </Button>
                    )}
                  </Card>
                ))}
            </div>
          </section>
        ))}
    </>
  );
}
