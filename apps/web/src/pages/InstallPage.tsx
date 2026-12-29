import type { ConfigField, FieldOptions, InstallDetail, TestResult } from "@mcpberth/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { Combobox } from "../components/Combobox";
import { SignIn } from "../components/SignIn";
import { Unavailable } from "../components/Unavailable";
import { Button, buttonClass, Card, ErrorText, Input, StatusBadge, Title } from "../components/ui";

const oauthMessages: Record<string, string> = {
  connected: "Account connected.",
  denied: "Authorization was cancelled.",
  failed: "Connecting failed. Try again, or ask your administrator to check the Google client.",
};

export function InstallPage() {
  const { id } = useParams();
  const query = useQuery({
    queryKey: ["install", id],
    queryFn: () => api<InstallDetail>(`/api/installs/${id}`),
  });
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
      <div key={field.key}>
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
    return (
      <label key={field.key} className="block text-sm">
        {field.label}
        {field.required && " *"}
        {field.type === "boolean" ? (
          <input
            type="checkbox"
            className="ml-2"
            checked={values[field.key] === true}
            onChange={(e) => set(e.target.checked)}
          />
        ) : (
          <Input
            type={field.secret ? "password" : field.type === "number" ? "number" : "text"}
            autoComplete={field.secret ? "new-password" : "off"}
            required={field.required && !stored}
            placeholder={stored ? "Saved — leave blank to keep" : ""}
            value={String(values[field.key])}
            onChange={(e) => set(e.target.value)}
          />
        )}
        {field.description && <span className="text-xs text-neutral-500">{field.description}</span>}
      </label>
    );
  };

  const oauth = params.get("oauth");

  return (
    <>
      <div className="flex items-center gap-3">
        <Title>
          {connector.icon} {install.displayName}
        </Title>
        <StatusBadge status={install.status} />
      </div>
      {oauth && <p className="text-sm font-medium">{oauthMessages[oauth]}</p>}

      {connector.unavailable && <Unavailable connector={connector} />}

      {hasAccount && !connector.unavailable && (
        <Card>
          <h2 className="mb-2 font-medium">1. Connect your account</h2>
          {install.connected ? (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span>Your account is connected.</span>
              <Button variant="outline" onClick={() => disconnect.mutate()}>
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
            <a href={`${path}/oauth/start`} className={buttonClass()}>
              Connect
            </a>
          )}
          <ErrorText error={disconnect.error} />
        </Card>
      )}

      <Card>
        <h2 className="mb-3 font-medium">{hasAccount ? "2. Settings" : "Settings"}</h2>
        {!configurable && (
          <p className="mb-3 text-sm text-neutral-500">
            Connect your account to choose its settings.
          </p>
        )}
        <form onSubmit={save} className="space-y-3">
          <label className="block text-sm">
            Name
            <Input required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          {configurable && connector.fields.map(renderField)}
          <ErrorText error={update.error} />
          <Button type="submit" disabled={update.isPending}>
            Save
          </Button>
        </form>
      </Card>

      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            disabled={test.isPending || Boolean(connector.unavailable)}
            onClick={() => test.mutate()}
          >
            Test
          </Button>
          <label className="ml-auto flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={install.enabled}
              onChange={(e) => update.mutate({ enabled: e.target.checked })}
            />
            Enabled
          </label>
          <Button
            variant="danger"
            onClick={() => confirm(`Delete ${install.displayName}?`) && remove.mutate()}
          >
            Delete
          </Button>
        </div>
        {test.data && (
          <p className={`mt-2 text-sm ${test.data.ok ? "text-green-600" : "text-red-600"}`}>
            {test.data.message}
          </p>
        )}
        <ErrorText error={test.error ?? remove.error} />
      </Card>

      <Card>
        <h2 className="font-medium">Tools</h2>
        <p className="mb-2 text-sm text-neutral-500">
          Clients only see the tools ticked here. This applies to {install.displayName} only.
          {!install.enabled && " The whole connector is currently disabled."}
        </p>
        <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
          {install.tools.map((tool) => (
            <li key={tool.name}>
              <label className="flex items-start gap-3 py-2">
                <input
                  type="checkbox"
                  className="mt-1"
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
                <span>
                  <code>{tool.name}</code>
                  <span className="block text-neutral-500">{tool.description}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
