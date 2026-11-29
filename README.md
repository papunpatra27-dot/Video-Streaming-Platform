# Meridian — Streaming & Financial Services Platform

Meridian is a multi-user OTT video streaming and financial services platform featuring React 19 + TypeScript on the frontend, Java 21 + Spring Boot 3.4 microservices (`api-gateway`, `auth-service`, `streaming-service`, `billing-financing-service`), PostgreSQL 16 + Flyway schemas, Redis concurrency & rate limiting, Apache Kafka event streaming, and automated AWS EKS + Argo CD GitOps deployment.

## Architecture

| Layer | Technology | Location | Responsibility |
| :--- | :--- | :--- | :--- |
| **Frontend & BFF** | React 19, Vite, Tailwind CSS v4, Express BFF | `src/`, `server.ts` | Adaptive HTML5 Canvas player, Multi-Stream 4-pane workspace, Card/UPI/EMI checkout, reverse-proxy to `SPRING_GATEWAY_URL` |
| **API Gateway** | Spring Cloud Gateway, Redis RateLimiter, JJWT | `services/api-gateway` | Edge JWT validation, `X-Correlation-Id` propagation, `X-Auth-User-Id` header injection, token-bucket rate limiting |
| **Auth Service** | Spring Boot 3.4, Spring Security (BCrypt-12), Postgres, Kafka | `services/auth-service` | Registration, login, household profiles & PIN locks, `security_audit_logs`, Kafka tier-sync consumer |
| **Streaming Service** | Spring Boot 3.4, Redis ZSET, Postgres, Kafka | `services/streaming-service` | Catalog & maturity enforcement, atomic concurrent stream slot limiter, HMAC-SHA256 signed HLS `.m3u8` manifests |
| **Billing & Financing** | Spring Boot 3.4, Stripe SDK, Razorpay HMAC, BigDecimal EMI, Kafka Outbox | `services/billing-financing-service` | Idempotent `PaymentIntent` checkout, 3/6/12-month EMI origination & amortization, webhook verification, Transactional Outbox publisher |
| **Cloud & GitOps** | Terraform (AWS), Kubernetes Kustomize, Argo CD, GitHub Actions | `infra/`, `.github/workflows/` | VPC, EKS 1.31, RDS Multi-AZ Postgres, ElastiCache Redis 7.1 TLS, MSK Kafka 3.7, ECR, IRSA, ExternalSecrets, Argo CD ApplicationSet |

## Local Full-Stack Run (Docker Compose)

Starts PostgreSQL 16 (with isolated databases `meridian_auth`, `meridian_streaming`, `meridian_billing`), Redis 7.4, Apache Kafka (KRaft), all four Spring Boot 3.4 microservices, and the React web frontend:

```bash
cp .env.example .env
docker compose up --build
```

- Web UI & BFF: `http://localhost:3000`
- Spring Cloud API Gateway: `http://localhost:8080`

## Local Preview Mode (Node + Vite)

```bash
npm install --legacy-peer-deps
npm run dev
```

## AWS EKS & Argo CD GitOps Deployment

1. **Provision AWS Infrastructure**:
   ```bash
   cd infra/terraform
   cp terraform.tfvars.example terraform.tfvars
   terraform init && terraform apply
   ```
   Provisions VPC, EKS 1.31, RDS Multi-AZ PostgreSQL, ElastiCache Redis TLS, MSK Kafka, KMS CMK, ECR repositories, IRSA roles, AWS Load Balancer Controller, External Secrets Operator, and Argo CD.
2. **Bootstrap Argo CD GitOps**:
   ```bash
   kubectl apply -f infra/argocd/applicationset-meridian.yaml
   ```
   Syncs `infra/k8s/base/shared` (Namespace, IRSA ServiceAccount, ConfigMap, ExternalSecret, NetworkPolicy, ALB Ingress) and `infra/k8s/overlays/prod/*` via automated prune + self-heal.
3. **Automated CI/CD**:
   Pushes to `main` run `.github/workflows/meridian-gitops-cd.yml` (`mvn -B verify`, `npm run lint && npm run build`, ECR push, and Kustomize image tag commit for Argo CD).
