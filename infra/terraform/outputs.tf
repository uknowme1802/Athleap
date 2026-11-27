# Copy these into the GitHub "staging" environment as variables (see infra/README.md).

output "STAGING_API_URL" {
  value = "${local.public_api_url}/v1"
}

output "AWS_REGION" {
  value = var.region
}

output "AWS_DEPLOY_ROLE_ARN" {
  value = aws_iam_role.github_deploy.arn
}

output "ECR_REPOSITORY" {
  value = aws_ecr_repository.api.name
}

output "ECS_CLUSTER" {
  value = aws_ecs_cluster.main.name
}

output "ECS_SERVICE" {
  value = aws_ecs_service.api.name
}

output "ECS_TASK_FAMILY" {
  value = aws_ecs_task_definition.api.family
}

output "ECS_SUBNETS" {
  value = join(",", aws_subnet.public[*].id)
}

output "ECS_SECURITY_GROUPS" {
  value = aws_security_group.api.id
}

output "media_cdn_domain" {
  value = aws_cloudfront_distribution.media.domain_name
}
