import type { ConfigField, FieldOptions, InstallDetail, TestResult } from "@mcpberth/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { Combobox } from "../components/Combobox";
import { SignIn } from "../components/SignIn";
import { Unavailable } from "../components/Unavailable";
import {
  Button,
  buttonClass,
  Callout,
  Card,
  Checkbox,
  ErrorText,
  Input,
  Loading,
  StatusBadge,
  Switch,
  Title,
} from "../components/ui";

const oauthMessages: Record<string, [string, "success" | "warning" | "danger"]> = {
  connected: ["Account connected.", "success"],
  denied: ["Authorization was cancelled.", "warning"],
  failed: [
    "Connecting failed. Try again, or ask your administrator to check the Google client.",
    "danger",
  ],
};

export function InstallPage() {
  const { id } = useParams();
  const query = useQuery({
    queryKey: ["install", id],
    queryFn: () => api<InstallDetail>(`/api/installs/${id}`),
  });
  if (query.isPending) return <Loading />;
  if (!query.data) return <ErrorText error={query.error} />;
  return <InstallView key={query.data.id} install={query.data} />;
}

function InstallView({ install }: { install: InstallDetail }) {
  const { connector } = install;
  const path = `/api/installs/${install.id}`;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const [name, setName] = useState(install.displayName);
  const [values, setValues] = useState<Record<string, string | boolean>>(() =>
    Object.fromEntries(
      connector.fields.map((field) => {
        const value = install.config[field.key];
        return [field.key, field.type === "boolean" ? value === true : String(value ?? "")];
      }),
    ),
  );

  const refresh = (data: InstallDetail) => {
    queryClient.setQueryData(["install", install.id], data);
    return queryClient.invalidateQueries({ queryKey: ["installs"] });
  };
  const update = useMutation({
    mutationFn: (body: object) => api<InstallDetail>(path, "PATCH", body),
    onSuccess: refresh,
  });
  const disconnect = useMutation({
    mutationFn: () => api<InstallDetail>(`${path}/oauth/disconnect`, "POST"),
    onSuccess: (data) => {
      // Forget choices the server dropped along with the account.
      setValues((current) => ({
        ...current,
        ...Object.fromEntries(
          connector.fields.filter((f) => f.dynamicOptions).map((f) => [f.key, ""]),
        ),
      }));
      return refresh(data);
    },
  });
  const usesOAuth = Boolean(connector.oauthRedirectUri);
  const hasAccount = usesOAuth || connector.signIn;
  const configurable = !hasAccount || install.connected;
  const options = useQuery({
    queryKey: ["install-options", install.id],
    queryFn: () => api<FieldOptions>(`${path}/options`),
    enabled:
      configurable && !connector.unavailable && connector.fields.some((f) => f.dynamicOptions),
  });
  const test = useMutation({
    mutationFn: () => api<TestResult>(`${path}/test`, "POST"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["install", install.id] }),
  });
  const remove = useMutation({
    mutationFn: () => api(path, "DELETE"),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["installs"] });
      navigate("/connectors");
    },
  });

  function save(event: FormEvent) {
    event.preventDefault();
    const config = Object.fromEntries(
      connector.fields.map((field) => {
        const value = values[field.key]!;
        return [field.key, field.type === "number" && value !== "" ? Number(value) : value];
      }),
    );
    update.mutate(
      { displayName: name, ...(configurable && { config }) },
      {
        // Secrets are write-only, so blank the inputs once stored.
        onSuccess: () =>
          setValues((current) => ({
            ...current,
            ...Object.fromEntries(connector.fields.filter((f) => f.secret).map((f) => [f.key, ""])),
          })),
      },
    );
  }

  const renderCombobox = (field: ConfigField) => {
    const value = String(values[field.key]);
    return (
      <div key={field.key} className="space-y-1">
        <Combobox
          label={field.label}
          value={value}
          options={options.data?.[field.key] ?? []}
          onChange={(next) => setValues((current) => ({ ...current, [field.key]: next }))}
        />
        {options.isFetching && <p className="text-xs text-neutral-500">Loading…</p>}
        <ErrorText error={options.error} />
      </div>
    );
  };

  const renderField = (field: ConfigField) => {
    if (field.dynamicOptions) return renderCombobox(field);
    const stored = field.secret && install.secretsSet.includes(field.key);
    const set = (value: string | boolean) =>
      setValues((current) => ({ ...current, [field.key]: value }));
    if (field.type === "boolean") {
      return (
        <label key={field.key} className="flex items-start gap-3 py-1 text-sm">
          <Checkbox
            className="mt-0.5"
            checked={values[field.key] === true}
            onChange={(e) => set(e.target.checked)}
          />
          <span>
            {field.label}
            {field.description && (
              <span className="block text-xs text-neutral-500">{field.description}</span>
            )}
          </span>
        </label>
      );
    }
    return (
      <label key={field.key} className="block space-y-1 text-sm">
        <span>
          {field.label}
          {field.required && <span className="text-neutral-400"> *</span>}
        </span>
        <Input
          type={field.secret ? "password" : field.type === "number" ? "number" : "text"}
          autoComplete={field.secret ? "new-password" : "off"}
          required={field.required && !stored}
          placeholder={stored ? "Saved — leave blank to keep" : ""}
          value={String(values[field.key])}
          onChange={(e) => set(e.target.value)}
        />
        {field.description && (
          <span className="block text-xs text-neutral-500">{field.description}</span>
        )}
      </label>
    );
  };

  const oauth = oauthMessages[params.get("oauth") ?? ""];

  return (
    <>
      <div className="space-y-2">
        <Link to="/connectors" className="text-sm text-neutral-500 hover:underline">
          ← Connectors
        </Link>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Title>
            <span aria-hidden>{connector.icon}</span> {install.displayName}
          </Title>
          <StatusBadge status={install.status} />
        </div>
      </div>
      {oauth && <Callout variant={oauth[1]}>{oauth[0]}</Callout>}

      {connector.unavailable && <Unavailable connector={connector} />}

      {hasAccount && !connector.unavailable && (
        <Card title="1. Connect your account">
          {install.connected ? (
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <span>Your account is connected.</span>
              <Button
                variant="outline"
                disabled={disconnect.isPending}
                onClick={() => disconnect.mutate()}
              >
                Disconnect
              </Button>
            </div>
          ) : connector.signIn ? (
            <SignIn
              path={path}
              onConnected={() =>
                queryClient.invalidateQueries({ queryKey: ["install", install.id] })
              }
            />
          ) : (
            <a href={`${path}/oauth/start`} className={buttonClass("primary", "w-full sm:w-auto")}>
              Connect
            </a>
          )}
          <ErrorText error={disconnect.error} />
        </Card>
      )}

      <Card
        title={hasAccount ? "2. Settings" : "Settings"}
        description={!configurable && "Connect your account to choose its settings."}
      >
        <form onSubmit={save} className="space-y-4">
          <label className="block space-y-1 text-sm">
            <span>Name</span>
            <Input required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          {configurable && connector.fields.map(renderField)}
          <ErrorText error={update.error} />
          <Button type="submit" className="w-full sm:w-auto" disabled={update.isPending}>
            Save
          </Button>
        </form>
      </Card>

      <Card
        title="Tools"
        description={
          <>
            Clients only see the tools switched on here. This applies to {install.displayName} only.
            {!install.enabled && " The whole connector is currently disabled."}
          </>
        }
        actions={
          <label className="flex items-center gap-2 text-sm">
            Enabled
            <Switch
              label="Connector enabled"
              checked={install.enabled}
              disabled={update.isPending}
              onChange={(enabled) => update.mutate({ enabled })}
            />
          </label>
        }
      >
        <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
          {install.tools.map((tool) => (
            <li key={tool.name}>
              <label className="flex items-start gap-3 py-3">
                <Checkbox
                  className="mt-0.5"
                  checked={tool.enabled}
                  disabled={update.isPending}
                  onChange={(e) =>
                    update.mutate({
                      disabledTools: install.tools
                        .filter((t) => (t.name === tool.name ? !e.target.checked : !t.enabled))
                        .map((t) => t.name),
                    })
                  }
                />
                <span className="min-w-0">
                  <code>{tool.name}</code>
                  <span className="mt-0.5 block text-neutral-500">{tool.description}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </Card>

      <Card
        title="Connection"
        actions={
          <Button
            variant="outline"
            disabled={test.isPending || Boolean(connector.unavailable)}
            onClick={() => test.mutate()}
          >
            {test.isPending ? "Testing…" : "Test"}
          </Button>
        }
      >
        {test.data && (
          <Callout variant={test.data.ok ? "success" : "danger"}>{test.data.message}</Callout>
        )}
        <ErrorText error={test.error} />
        {!test.data && !test.error && (
          <p className="text-sm text-neutral-500">
            Check that the connector can reach its service.
          </p>
        )}
      </Card>

      <Card
        title="Delete this install"
        description="Removes its settings, stored secrets and tools. Call history is kept."
        actions={
          <Button
            variant="danger"
            disabled={remove.isPending}
            onClick={() => confirm(`Delete ${install.displayName}?`) && remove.mutate()}
          >
            Delete
          </Button>
        }
      >
        <ErrorText error={remove.error} />
      </Card>
    </>
  );
}
