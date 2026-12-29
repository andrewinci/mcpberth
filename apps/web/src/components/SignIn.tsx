import type { SignInInput, SignInStep } from "@mcpberth/shared";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api";
import { Button, ErrorText, Input } from "./ui";

const fields = {
  phone: { label: "Phone number, with country code", type: "tel", action: "Send code" },
  code: { label: "Code Telegram sent you", type: "text", action: "Verify" },
  password: { label: "Two-step verification password", type: "password", action: "Sign in" },
} as const;

export function SignIn({ path, onConnected }: { path: string; onConnected: () => void }) {
  const [field, setField] = useState<keyof typeof fields>("phone");
  const [value, setValue] = useState("");
  const submit = useMutation({
    mutationFn: () =>
      api<{ step: SignInStep }>(`${path}/sign-in`, "POST", { [field]: value } as SignInInput),
    onSuccess: ({ step }) => {
      setValue("");
      if (step === "connected") return onConnected();
      setField(step === "code_required" ? "code" : "password");
    },
  });
  const { label, type, action } = fields[field];

  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit.mutate();
      }}
    >
      <label className="block space-y-1 text-sm">
        <span>{label}</span>
        <Input
          required
          type={type}
          autoFocus
          autoComplete={field === "code" ? "one-time-code" : "off"}
          inputMode={field === "code" ? "numeric" : undefined}
          placeholder={field === "phone" ? "+441234567890" : ""}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <ErrorText error={submit.error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={submit.isPending}>
          {action}
        </Button>
        {field !== "phone" && (
          <Button
            variant="outline"
            onClick={() => {
              setField("phone");
              setValue("");
              submit.reset();
            }}
          >
            Start again
          </Button>
        )}
      </div>
    </form>
  );
}
