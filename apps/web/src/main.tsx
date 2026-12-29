import type { Me } from "@mcphub/shared";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, NavLink, Route, Routes } from "react-router-dom";
import { api, ApiError } from "./api";
import { buttonClass, ErrorText, Title } from "./components/ui";
import "./index.css";
import { Admin } from "./pages/Admin";
import { Catalog } from "./pages/Catalog";
import { Dashboard } from "./pages/Dashboard";
import { InstallPage } from "./pages/InstallPage";
import { Tokens } from "./pages/Tokens";

function App() {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/api/me"), retry: false });

  if (me.isPending) return null;
  if (!me.data) {
    const loggedOut = me.error instanceof ApiError && me.error.status === 401;
    return (
      <main className="mx-auto mt-32 max-w-sm space-y-4 text-center">
        <Title>mcphub</Title>
        {!loggedOut && <ErrorText error={me.error} />}
        <a href="/auth/login" className={buttonClass()}>
          Sign in
        </a>
      </main>
    );
  }

  const links = [
    ["/", "Dashboard"],
    ["/catalog", "Catalog"],
    ["/tokens", "Tokens"],
    ...(me.data.isAdmin ? [["/admin", "Admin"]] : []),
  ] as [string, string][];

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <nav className="flex flex-wrap items-center gap-4 text-sm">
        <strong>mcphub</strong>
        {links.map(([to, label]) => (
          <NavLink key={to} to={to} end className={({ isActive }) => (isActive ? "underline" : "")}>
            {label}
          </NavLink>
        ))}
        <span className="ml-auto text-neutral-500">{me.data.email}</span>
        <a href="/auth/logout">Sign out</a>
      </nav>
      <Routes>
        <Route path="/" element={<Dashboard me={me.data} />} />
        <Route path="/catalog" element={<Catalog />} />
        <Route path="/installs/:id" element={<InstallPage />} />
        <Route path="/tokens" element={<Tokens me={me.data} />} />
        {me.data.isAdmin && <Route path="/admin" element={<Admin />} />}
        <Route path="*" element={<p>Page not found.</p>} />
      </Routes>
    </div>
  );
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
