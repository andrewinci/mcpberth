import type { ConsentRequest } from "@mcpberth/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { api } from "../api";
import { Button, Card, ErrorText, Title } from "../components/ui";

export function Consent() {
  const [params] = useSearchParams();
  const path = `/api/oauth/requests/${encodeURIComponent(params.get("request") ?? "")}`;
  const request = useQuery({
    queryKey: ["consent", path],
    queryFn: () => api<ConsentRequest>(path),
    retry: false,
  });
  const decide = useMutation({
    mutationFn: (approve: boolean) => api<{ redirectTo: string }>(path, "POST", { approve }),
    onSuccess: ({ redirectTo }) => window.location.assign(redirectTo),
  });

  return (
    <>
      <Title>Connect an app</Title>
      <ErrorText error={request.error ?? decide.error} />
      {request.data && (
        <Card>
          <p>
            <strong>{request.data.clientName}</strong> wants to use your mcpberth tools.
          </p>
          <p className="my-3 text-sm text-neutral-500">
            It will be able to use every tool you have switched on, including ones that change or
            delete data. You will be sent back to <code>{request.data.redirectHost}</code>. Only
            allow this if you started it yourself just now.
          </p>
          <div className="flex gap-2">
            <Button
              disabled={decide.isPending || decide.isSuccess}
              onClick={() => decide.mutate(true)}
            >
              Allow
            </Button>
            <Button
              variant="outline"
              disabled={decide.isPending || decide.isSuccess}
              onClick={() => decide.mutate(false)}
            >
              Cancel
            </Button>
          </div>
        </Card>
      )}
    </>
  );
}
