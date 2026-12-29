import type { AuthMethods } from "@mcpberth/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api";
import { Button, buttonClass, Card, ErrorText, Input, Loading } from "../components/ui";

export function Login() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const methods = useQuery({
    queryKey: ["auth-methods"],
    queryFn: () => api<AuthMethods>("/auth/methods"),
  });
  const login = useMutation({
    mutationFn: () => api("/auth/password", "POST", { username, password }),
    onSuccess: () => window.location.reload(),
  });

  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center">
          <h1 className="text-3xl font-semibold tracking-tight">mcpberth</h1>
          <p className="mt-1 text-sm text-neutral-500">Sign in to manage your connectors</p>
        </div>
        <ErrorText error={methods.error} />
        {methods.isPending && <Loading />}
        {methods.data && (
          <Card>
            <div className="space-y-4">
              {methods.data.password && (
                <form
                  className="space-y-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    login.mutate();
                  }}
                >
                  <label className="block space-y-1 text-sm">
                    <span>Username</span>
                    <Input
                      required
                      autoComplete="username"
                      autoCapitalize="none"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                    />
                  </label>
                  <label className="block space-y-1 text-sm">
                    <span>Password</span>
                    <Input
                      required
                      type="password"
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </label>
                  <ErrorText error={login.error} />
                  <Button type="submit" className="w-full" disabled={login.isPending}>
                    Sign in
                  </Button>
                </form>
              )}
              {methods.data.password && methods.data.oidc && (
                <div className="flex items-center gap-3 text-xs text-neutral-500">
                  <hr className="flex-1 border-neutral-200 dark:border-neutral-800" />
                  or
                  <hr className="flex-1 border-neutral-200 dark:border-neutral-800" />
                </div>
              )}
              {methods.data.oidc && (
                <a
                  href="/auth/login"
                  className={buttonClass(methods.data.password ? "outline" : "primary", "w-full")}
                >
                  Sign in with SSO
                </a>
              )}
            </div>
          </Card>
        )}
      </div>
    </main>
  );
}
