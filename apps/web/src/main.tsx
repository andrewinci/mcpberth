import type { Me } from "@mcpberth/shared";
import { QueryClient, QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes } from "react-router-dom";
import { api, ApiError } from "./api";
import { Button, cx, ErrorText, Loading } from "./components/ui";
import "./index.css";
import { Activity } from "./pages/Activity";
import { Admin } from "./pages/Admin";
import { Connectors } from "./pages/Connectors";
import { Dashboard } from "./pages/Dashboard";
import { InstallPage } from "./pages/InstallPage";
import { Login } from "./pages/Login";
import { Skills } from "./pages/Skills";
import { Tokens } from "./pages/Tokens";

function Shell({ me }: { me: Me }) {
  const logout = useMutation({
    mutationFn: () => api("/auth/logout", "POST"),
    onSettled: () => window.location.assign("/"),
  });
  const links = [
    ["/", "Dashboard"],
    ["/connectors", "Connectors"],
    ["/skills", "Skills"],
    ["/tokens", "Tokens"],
    ["/activity", "Activity"],
    ...(me.isAdmin ? [["/admin", "Admin"]] : []),
  ] as [string, string][];

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-20 border-b border-neutral-200 bg-white/85 backdrop-blur dark:border-neutral-800 dark:bg-neutral-950/85">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-3 px-4">
          <Link to="/" className="font-semibold tracking-tight">
            mcpberth
          </Link>
          <span
            className="ml-auto hidden min-w-0 truncate text-sm text-neutral-500 sm:block"
            title={me.email}
          >
            {me.email}
          </span>
          <Button
            variant="ghost"
            className="-mr-2 ml-auto sm:ml-0"
            disabled={logout.isPending}
            onClick={() => logout.mutate()}
          >
            Sign out
          </Button>
        </div>
        <nav
          aria-label="Main"
          className="mx-auto flex max-w-3xl gap-1 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:-mt-1"
        >
          {links.map(([to, label]) => (
            <NavLink
              key={to}
              to={to}
              end
              className={({ isActive }) =>
                cx(
                  "shrink-0 rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors",
                  isActive
                    ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                    : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-white",
                )
              }
            >
              {label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-4 p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <Routes>
          <Route path="/" element={<Dashboard me={me} />} />
          <Route path="/connectors" element={<Connectors />} />
          <Route path="/catalog" element={<Navigate to="/connectors" replace />} />
          <Route path="/installs/:id" element={<InstallPage />} />
          <Route path="/skills" element={<Skills me={me} />} />
          <Route path="/activity" element={<Activity me={me} />} />
          <Route path="/tokens" element={<Tokens me={me} />} />
          <Route path="/usage" element={<Navigate to="/" replace />} />
          {me.isAdmin && <Route path="/admin" element={<Admin />} />}
          <Route
            path="*"
            element={
              <p className="text-sm">
                Page not found.{" "}
                <Link to="/" className="underline">
                  Back to the dashboard
                </Link>
              </p>
            }
          />
        </Routes>
      </main>
    </div>
  );
}

function App() {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/api/me"), retry: false });

  if (me.isPending) return <Loading />;
  if (!me.data) {
    const loggedOut = me.error instanceof ApiError && me.error.status === 401;
    return loggedOut ? (
      <Login />
    ) : (
      <div className="p-4">
        <ErrorText error={me.error} />
      </div>
    );
  }
  return <Shell me={me.data} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={new QueryClient()}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
