variable "aws_region" {
  description = "AWS region for Meridian EKS, RDS, ElastiCache, and MSK"
  type        = string
  default     = "us-east-1"
}

variable "environment" {
  description = "Deployment environment label"
  type        = string
  default     = "prod"
}

variable "cluster_name" {
  description = "Amazon EKS cluster name"
  type        = string
  default     = "meridian-prod-eks"
}

variable "vpc_cidr" {
  description = "CIDR block for Meridian production VPC"
  type        = string
  default     = "10.20.0.0/16"
}

variable "db_instance_class" {
  description = "RDS PostgreSQL instance class"
  type        = string
  default     = "db.m6i.large"
}

variable "redis_node_type" {
  description = "ElastiCache Redis node type"
  type        = string
  default     = "cache.r7g.large"
}

variable "kafka_instance_type" {
  description = "Amazon MSK Kafka broker instance type"
  type        = string
  default     = "kafka.m7g.large"
}

variable "github_repo" {
  description = "GitHub repository in owner/name format for OIDC ECR push authorization"
  type        = string
  default     = "meridian-platform/meridian-gitops"
}

variable "domain_name" {
  description = "Public streaming platform hostname routed via AWS ALB Ingress"
  type        = string
  default     = "stream.meridian.example.com"
}
