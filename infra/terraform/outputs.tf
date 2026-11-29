output "eks_cluster_name" {
  description = "Provisioned Amazon EKS cluster name"
  value       = module.eks.cluster_name
}

output "eks_cluster_endpoint" {
  description = "Amazon EKS API server endpoint"
  value       = module.eks.cluster_endpoint
}

output "rds_endpoint" {
  description = "Multi-AZ RDS PostgreSQL endpoint"
  value       = aws_db_instance.postgres.endpoint
}

output "redis_primary_endpoint" {
  description = "ElastiCache Redis primary TLS endpoint"
  value       = aws_elasticache_replication_group.redis.primary_endpoint_address
}

output "msk_bootstrap_brokers_tls" {
  description = "Amazon MSK Kafka TLS bootstrap brokers"
  value       = aws_msk_cluster.kafka.bootstrap_brokers_tls
}

output "ecr_repository_urls" {
  description = "Amazon ECR image repository URLs per microservice"
  value       = { for k, repo in aws_ecr_repository.microservices : k => repo.repository_url }
}

output "workload_irsa_role_arn" {
  description = "IAM Role ARN for Kubernetes ServiceAccount meridian/meridian-workload-sa"
  value       = aws_iam_role.meridian_workload.arn
}

output "github_ecr_oidc_role_arn" {
  description = "IAM Role ARN for GitHub Actions OIDC ECR image pushes"
  value       = aws_iam_role.github_ecr_oidc.arn
}

output "runtime_secret_arn" {
  description = "AWS Secrets Manager ARN for Meridian runtime secrets"
  value       = aws_secretsmanager_secret.runtime.arn
}
