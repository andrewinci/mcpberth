# mcpberth Helm chart

Built on the [bjw-s common library](https://bjw-s-labs.github.io/helm-charts/).

```sh
kubectl create secret generic mcpberth -n mcpberth \
  --from-literal=MCPBERTH_ENCRYPTION_KEY="$(openssl rand -base64 32)" \
  --from-literal=SESSION_SECRET="$(openssl rand -hex 32)" \
  --from-literal=ADMIN_USERNAME=admin --from-literal=ADMIN_PASSWORD='change-me-please'
helm repo add bjw-s https://bjw-s-labs.github.io/helm-charts
helm dependency build charts/mcpberth
helm install mcpberth charts/mcpberth -n mcpberth -f my-values.yaml
```

A minimal `my-values.yaml`:

```yaml
controllers:
  main:
    containers:
      app:
        env:
          BASE_URL: https://mcp.example.com
        envFrom:
          - secretRef: { name: mcpberth }

allowedHosts:
  - { host: api.telegram.org, port: 443 }
```

`allowedHosts` is the only place to list outbound destinations. The chart turns it into both
`OUTBOUND_ALLOWED_HOSTS` and the network policy, and refuses to render if you set the variable
yourself. See [outbound connections](../../docs/outbound.md).

## What the network policy enforces

| `networkPolicy.type` | Host names          | Private networks               |
| -------------------- | ------------------- | ------------------------------ |
| `kubernetes`         | Enforced by the app | Only listed addresses and pods |
| `cilium`             | Enforced by both    | Only listed addresses and pods |

A standard NetworkPolicy cannot match names. With `kubernetes`, a public name opens its port to any
public address at the network level, and the app alone decides which names are allowed. k3s with its
built-in network policy controller is in this group. A network policy also needs a network plugin
that enforces it.

## Incoming traffic

Only the namespaces in `networkPolicy.ingressFrom` may connect, by default `traefik` and
`cloudflared`. Add anything else that calls mcpberth, such as a dashboard's health check, Prometheus
or in-cluster clients.

## Upgrades

The chart runs a fixed image version. To upgrade, change `controllers.main.containers.app.image.tag`.
