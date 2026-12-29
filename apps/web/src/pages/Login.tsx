import type { AuthMethods } from "@mcpberth/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api";
import { Button, buttonClass, ErrorText, Input, Title } from "../components/ui";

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
    <main className="mx-auto mt-32 max-w-sm space-y-4 p-4 text-center">
      <Title>mcpberth</Title>
      <ErrorText error={methods.error} />
      {methods.data?.password && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            login.mutate();
          }}
        >
          <Input
            required
            aria-label="Username"
            placeholder="Username"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
          <Input
            required
            type="password"
            aria-label="Password"
            placeholder="Password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <ErrorText error={login.error} />
          <Button type="submit" disabled={login.isPending}>
            Sign in
          </Button>
        </form>
      )}
      {methods.data?.oidc && (
        <a
          href={`/auth/login?returnTo=${encodeURIComponent(location.pathname + location.search)}`}
          className={buttonClass(methods.data.password ? "outline" : "primary")}
        >
          Sign in with SSO
        </a>
      )}
    </main>
  );
}
