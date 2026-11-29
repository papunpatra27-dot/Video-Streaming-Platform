# Meridian Setup Guide — Local & AWS EKS Cloud

This guide covers running **Meridian** locally (either standalone Node/React for rapid UI/API testing or the full Docker Compose microservices stack with Spring Boot 3.4, PostgreSQL, Redis, and Kafka) and deploying it to **AWS EKS** via **Terraform**, **GitHub Actions**, **Kustomize**, and **Argo CD**.

---

## 0. Production Readiness Checklist (Read Before Go-Live)

Before serving real customer traffic or real money, complete these external environment steps:

1. **Compile & Run Java Microservices in a JDK 21 / Maven / Docker Environment**
   - The React + Node BFF builds and runs directly in Node (`npm run lint && npm run build`).
   - The four Spring Boot 3.4 services in `services/` (`api-gateway`, `auth-service`, `streaming-service`, `billing-financing-service`) require **Java 21 + Maven 3.9+** or **Docker** (`docker compose up --build` or `mvn -B verify`) to compile and run integration tests.
2. **Replace Placeholder Infrastructure Values**
   - `ACCOUNT_ID` and `POOL_ID` in `infra/k8s/base/shared/platform-shared.yaml` and `infra/k8s/overlays/prod/*/kustomization.yaml`
   - `https://github.com/meridian-platform/meridian-gitops.git` in `infra/argocd/applicationset-meridian.yaml`
   - `stream.meridian.example.com` and HTTPS ACM certificate annotation (`alb.ingress.kubernetes.io/certificate-arn`) on `meridian-alb-ingress`
3. **Supply Real Secrets & Third-Party Accounts**
   - Generate strong 256-bit+ secrets for `JWT_SECRET` and `STREAM_TOKEN_SECRET`
   - Configure real `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` (built-in sandbox simulation runs when keys are omitted)
   - Configure a real OIDC Identity Provider (`OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_JWK_SET_URI` for Cognito / Okta / Keycloak)
4. **Media Origin & DRM**
   - The frontend includes an interactive Canvas + WebAudio adaptive player and multi-stream grid; connect signed CloudFront/HLS `.m3u8` URLs + Widevine/FairPlay DRM license keys when wiring production licensed video assets.

---

## 1. Local Setup — Option A (Fast Node/Express BFF + React + SQLite WAL)

Use this mode when iterating on the React UI, SQLite/PostgreSQL persistence, checkout/EMI ledger, and OIDC/multi-interface flows without Docker.

### Prerequisites
- Node.js `20+` (recommended `22`)
- `npm` or `bun`

### Steps

```bash
# 1. Install dependencies
npm install --legacy-peer-deps

# 2. Create local environment file
cp .env.example .env
```

Edit `.env` for local mode (you can leave `SPRING_GATEWAY_URL`, `REDIS_URL`, and `DATABASE_URL` empty to use the built-in SQLite WAL database at `/tmp/meridian-platform.db`, in-process Redis fallback, and outbox event bus):

```env
PORT=3000
NODE_ENV=development
APP_URL="http://localhost:3000"
JWT_SECRET="replace-with-a-32-plus-char-local-secret"
```

Start the dev server:

```bash
npm run dev
```

Verify locally:
- App UI: `http://localhost:3000`
- Health / Plans / Catalog: `http://localhost:3000/api/plans`, `http://localhost:3000/api/catalog`
- Prometheus metrics: `http://localhost:3000/api/metrics`

Type-check & production frontend bundle build:

```bash
npm run lint
npm run build
npm start
```

---

## 2. Local Setup — Option B (Full Distributed Stack via Docker Compose)

Runs the complete microservices topology locally:
- `postgres` (PostgreSQL 16 with `meridian_auth`, `meridian_streaming`, `meridian_billing` initialized via `infra/postgres/init-databases.sql`)
- `redis` (Redis 7.4 with AOF persistence for concurrent stream slots, catalog cache, OIDC PKCE state, and JWT revocation blocklist)
- `kafka` (Apache Kafka 3.8 KRaft broker)
- `auth-service` (`:8081`)
- `streaming-service` (`:8082`)
- `billing-financing-service` (`:8083`)
- `api-gateway` (`:8080`, Spring Cloud Gateway + `/api/workspace/bootstrap` aggregator)
- `web-frontend` (`:3000`, React + Node BFF proxying to `http://api-gateway:8080`)

### Prerequisites
- Docker Desktop / Docker Engine with Docker Compose v2

### Steps

```bash
# 1. Copy environment file and set local secrets
cp .env.example .env

# 2. Build and start all 8 containers
docker compose up --build
```

Wait until all services pass health checks, then verify:
- Frontend UI: `http://localhost:3000`
- Spring Cloud API Gateway: `http://localhost:8080/api/plans`
- Gateway Actuator Health & Prometheus Metrics:
  - `http://localhost:8080/actuator/health`
  - `http://localhost:8080/actuator/prometheus`

Stop and clean up volumes:

```bash
docker compose down -v
```

### Optional: Build & Test Spring Boot Services Directly with Maven

If you have **Java 21** and **Maven 3.9+** installed locally:

```bash
cd services
mvn -B verify
```

---

## 3. Cloud Deployment (AWS EKS + RDS + ElastiCache + MSK + Argo CD)

The `infra/` directory provisions a pure AWS stack (no GCP dependencies):
- **VPC** (3 AZ public/private subnets, NAT gateways)
- **EKS 1.31** with managed node groups (`core_services`, `streaming_edge`) + **IRSA**
- **Amazon RDS PostgreSQL 16.4** (Multi-AZ, KMS encrypted)
- **Amazon ElastiCache Redis 7.1** (TLS in transit, KMS encrypted at rest)
- **Amazon MSK Kafka 3.7.x** (3 brokers, TLS)
- **Amazon ECR** repositories (`api-gateway`, `auth-service`, `streaming-service`, `billing-financing-service`, `web-frontend`)
- **AWS Secrets Manager** (`meridian/<env>/runtime`) + **KMS CMK**
- **Helm Controllers**: AWS Load Balancer Controller, External Secrets Operator, and Argo CD

### Prerequisites
- AWS CLI v2 configured (`aws sts get-caller-identity`)
- Terraform `>= 1.8`
- `kubectl`, `helm`, `kustomize`
- A GitHub repository containing this codebase (update all references to `meridian-platform/meridian-gitops`)
- An ACM TLS certificate in your target AWS region (`us-east-1` by default) for your custom domain

### Step 1: Configure Terraform Variables & Replace Repo/Account Placeholders

1. Create `infra/terraform/terraform.tfvars` from the example:
   ```bash
   cp infra/terraform/terraform.tfvars.example infra/terraform/terraform.tfvars
   ```
   Update `github_repo` (e.g., `"your-org/your-repo"`), `domain_name`, `aws_region`, and sizing variables.

2. Update Kubernetes & Argo CD placeholders:
   - In `infra/k8s/base/shared/platform-shared.yaml`:
     - Replace `ACCOUNT_ID` in `eks.amazonaws.com/role-arn`
     - Replace `POOL_ID` in `OIDC_ISSUER_URI`, `OIDC_ISSUER_URL`, `OIDC_JWK_SET_URI` with your Cognito User Pool or external OIDC provider URL
     - Update `KAFKA_BOOTSTRAP_SERVERS`, `REDIS_HOST`, and `stream.meridian.example.com` with your provisioned endpoints/domain
     - Add `alb.ingress.kubernetes.io/certificate-arn: arn:aws:acm:...` to `meridian-alb-ingress`
   - In `infra/k8s/overlays/prod/*/kustomization.yaml`:
     - Ensure ECR image prefixes match your AWS account ID & region
   - In `infra/argocd/applicationset-meridian.yaml`:
     - Replace `https://github.com/meridian-platform/meridian-gitops.git` with your repository URL

### Step 2: Provision AWS Infrastructure with Terraform

```bash
cd infra/terraform
terraform init
terraform plan -out=tfplan
terraform apply tfplan
```

Capture the outputs (`cluster_name`, `rds_endpoint`, `redis_primary_endpoint`, `msk_bootstrap_brokers_tls`, `github_ecr_oidc_role_arn`, `runtime_secret_arn`):

```bash
terraform output
```

Connect `kubectl` to the new EKS cluster:

```bash
aws eks update-kubeconfig --region us-east-1 --name meridian-prod-eks
kubectl get nodes
```

### Step 3: Populate AWS Secrets Manager (`meridian/prod/runtime`)

Store runtime credentials and JDBC strings in Secrets Manager so External Secrets Operator syncs them into Kubernetes Secret `meridian-runtime-secrets` in namespace `meridian`:

```bash
aws secretsmanager put-secret-value \
  --secret-id meridian/prod/runtime \
  --secret-string '{
    "DB_USERNAME": "meridian_admin",
    "DB_PASSWORD": "<RDS_PASSWORD>",
    "AUTH_DB_URL": "jdbc:postgresql://<RDS_ENDPOINT>:5432/meridian_auth",
    "STREAMING_DB_URL": "jdbc:postgresql://<RDS_ENDPOINT>:5432/meridian_streaming",
    "BILLING_DB_URL": "jdbc:postgresql://<RDS_ENDPOINT>:5432/meridian_billing",
    "JWT_SECRET": "<STRONG_64_CHAR_SECRET>",
    "STREAM_TOKEN_SECRET": "<STRONG_64_CHAR_HMAC_SECRET>",
    "STRIPE_SECRET_KEY": "<sk_live_...>",
    "STRIPE_WEBHOOK_SECRET": "<whsec_...>",
    "RAZORPAY_KEY_ID": "<rzp_live_...>",
    "RAZORPAY_KEY_SECRET": "<rzp_secret>",
    "OIDC_CLIENT_ID": "<OIDC_CLIENT_ID>",
    "OIDC_CLIENT_SECRET": "<OIDC_CLIENT_SECRET>"
  }'
```

*(Note: Ensure the 3 PostgreSQL databases `meridian_auth`, `meridian_streaming`, and `meridian_billing` exist on the RDS instance—see `infra/postgres/init-databases.sql`.)*

### Step 4: Configure GitHub Actions OIDC & Build/Push Images

1. In your GitHub repository **Settings → Secrets and variables → Actions**, add:
   - `AWS_ECR_OIDC_ROLE` = value of Terraform output `github_ecr_oidc_role_arn`
2. Push your updated config to `main`. `.github/workflows/meridian-gitops-cd.yml` will automatically:
   - Run `mvn -B verify` across all 4 Spring Boot microservices
   - Run `npm run lint` and `npm run build` for the React frontend
   - Build and push all 5 container images to Amazon ECR via OIDC
   - Update image tags in `infra/k8s/overlays/prod/*/kustomization.yaml`

### Step 5: Bootstrap Argo CD GitOps Sync

Apply the Argo CD `AppProject`, shared wave (`-1`), and `ApplicationSet`:

```bash
kubectl apply -f infra/argocd/applicationset-meridian.yaml
```

Monitor deployment health:

```bash
kubectl -n argocd get applications
kubectl -n meridian get pods,svc,ingress
```

Access Argo CD UI (port-forward for initial admin verification):

```bash
kubectl -n argocd port-forward svc/argocd-server 8443:443
```

---

## 4. Key Endpoints & Observability Verification

| Component | Endpoint | Purpose |
|---|---|---|
| Web UI & BFF | `http://localhost:3000` | Cinema catalog, Multi-Stream grid, Plans/EMI checkout, Profiles, Platform console |
| Multi-Service Fan-Out | `GET /api/workspace/bootstrap` | Executes 3 parallel authenticated REST calls across Auth, Streaming, and Billing |
| OIDC PKCE Flow | `GET /api/auth/oidc/authorize` | Generates state + PKCE S256 challenge stored in Redis |
| JWT Logout Revocation | `POST /api/auth/logout` | Revokes active JWT in Redis blocklist |
| Prometheus Metrics (Node BFF) | `GET /api/metrics` | Prometheus text exposition format |
| Prometheus Metrics (Spring Boot) | `GET :8080/actuator/prometheus` | Micrometer + JVM + Kafka + HTTP metrics |
