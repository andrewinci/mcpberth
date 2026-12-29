import type { ConfigField, InstallDetail, TestResult } from "@mcpberth/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api";
import {
  Button,
  buttonClass,
  Card,
  CopyBlock,
  ErrorText,
  Input,
  StatusBadge,
  Title,
} from "../components/ui";

const oauthMessages: Record<string, string> = {
  connected: "Account connected.",
  denied: "Authorization was cancelled.",
  failed: "Connecting failed. Check the client ID and secret, then try again.",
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
    onSuccess: refresh,
  });
  const test = useMutation({
    mutationFn: () => api<TestResult>(`${path}/test`, "POST"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["install", install.id] }),
  });
  const remove = useMutation({
    mutationFn: () => api(path, "DELETE"),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["installs"] });
      navigate("/");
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
      { displayName: name, config },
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

  const shared = connector.sharedOAuthClient;
  const ownClient = connector.fields.some(
    (f) => f.oauthClient && (install.config[f.key] ?? install.secretsSet.includes(f.key)),
  );
  const useSharedClient = () =>
    update.mutate(
      {
        config: Object.fromEntries(
          connector.fields.filter((f) => f.oauthClient).map((f) => [f.key, null]),
        ),
      },
      {
        onSuccess: () =>
          setValues((current) => ({
            ...current,
            ...Object.fromEntries(
              connector.fields.filter((f) => f.oauthClient).map((f) => [f.key, ""]),
            ),
          })),
      },
    );

  const renderField = (field: ConfigField) => {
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

  const redirectHelp = connector.oauthRedirectUri && (
    <div className="text-sm">
      <p className="mb-1">
        Add this redirect URI to your OAuth client
        {connector.docsUrl && (
          <>
            {" "}
            (
            <a href={connector.docsUrl} target="_blank" rel="noreferrer" className="underline">
              setup guide
            </a>
            )
          </>
        )}
        :
      </p>
      <CopyBlock text={connector.oauthRedirectUri} />
    </div>
  );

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

      <Card>
        <h2 className="mb-3 font-medium">Settings</h2>
        {shared && !ownClient && (
          <p className="mb-3 text-sm">Click Connect below to link your account.</p>
        )}
        <form onSubmit={save} className="space-y-3">
          {!shared && redirectHelp}
          <label className="block text-sm">
            Name
            <Input required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          {connector.fields.filter((f) => !(shared && f.oauthClient)).map(renderField)}
          {shared && (
            <details open={ownClient}>
              <summary className="cursor-pointer text-sm">
                Advanced: use your own OAuth client
              </summary>
              <div className="mt-3 space-y-3">
                {redirectHelp}
                {connector.fields.filter((f) => f.oauthClient).map(renderField)}
                {ownClient && (
                  <Button variant="outline" onClick={useSharedClient}>
                    Use the shared client instead
                  </Button>
                )}
              </div>
            </details>
          )}
          <ErrorText error={update.error} />
          <Button type="submit" disabled={update.isPending}>
            Save
          </Button>
        </form>
      </Card>

      <Card>
        <div className="flex flex-wrap items-center gap-2">
          {connector.oauthRedirectUri &&
            (install.status === "connected" ? (
              <Button variant="outline" onClick={() => disconnect.mutate()}>
                Disconnect
              </Button>
            ) : (
              install.status !== "needs_config" && (
                <a href={`${path}/oauth/start`} className={buttonClass()}>
                  Connect
                </a>
              )
            ))}
          <Button variant="outline" disabled={test.isPending} onClick={() => test.mutate()}>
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
        <ErrorText error={test.error ?? disconnect.error ?? remove.error} />
      </Card>

      <Card>
        <h2 className="mb-2 font-medium">Tools</h2>
        {install.tools.length === 0 && <p className="text-sm">No tools while disabled.</p>}
        <ul className="space-y-1 text-sm">
          {install.tools.map((tool) => (
            <li key={tool.name}>
              <code>{tool.name}</code> <span className="text-neutral-500">{tool.description}</span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
