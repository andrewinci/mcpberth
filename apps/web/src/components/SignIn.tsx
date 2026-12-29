import type { SignInInput, SignInResult } from "@mcpberth/shared";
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
  const [linkCode, setLinkCode] = useState<string>();
  const [checked, setChecked] = useState(false);
  const submit = useMutation({
    mutationFn: () =>
      api<SignInResult>(
        `${path}/sign-in`,
        "POST",
        (linkCode ? { confirm: true } : { [field]: value }) as SignInInput,
      ),
    onSuccess: (result) => {
      setValue("");
      if (result.step === "connected") return onConnected();
      if (result.step === "link_required") {
        setChecked(Boolean(linkCode));
        return setLinkCode(result.linkCode);
      }
      setField(result.step === "code_required" ? "code" : "password");
    },
  });
  const { label, type, action } = fields[field];

  const restart = () => {
    setField("phone");
    setLinkCode(undefined);
    setChecked(false);
    setValue("");
    submit.reset();
  };

  if (linkCode) {
    return (
      <div className="space-y-3 text-sm">
        <ol className="list-decimal space-y-1 pl-5">
          <li>On your phone, open WhatsApp → Settings → Linked devices → Link a device.</li>
          <li>
            Choose <strong>Link with phone number instead</strong> and enter this code:
          </li>
        </ol>
        <p className="text-center font-mono text-2xl font-semibold tracking-widest">
          {linkCode.slice(0, 4)}-{linkCode.slice(4)}
        </p>
        <ErrorText error={submit.error} />
        {checked && !submit.isPending && <p role="status">Not linked yet.</p>}
        <div className="flex flex-wrap gap-2">
          <Button disabled={submit.isPending} onClick={() => submit.mutate()}>
            {submit.isPending ? "Checking…" : "I've entered the code"}
          </Button>
          <Button variant="outline" onClick={restart}>
            Start again
          </Button>
        </div>
      </div>
    );
  }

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
          <Button variant="outline" onClick={restart}>
            Start again
          </Button>
        )}
      </div>
    </form>
  );
}
