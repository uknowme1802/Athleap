variable "region" {
  description = "AWS region. me-central-1 is the UAE region."
  type        = string
  default     = "me-central-1"
}

variable "environment" {
  type    = string
  default = "staging"
}

variable "github_repo" {
  description = "GitHub repository allowed to deploy, as owner/name."
  type        = string
}

variable "create_github_oidc_provider" {
  description = "Set to false if this AWS account already has the GitHub OIDC provider."
  type        = bool
  default     = true
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "db_multi_az" {
  description = "Production uses true (a standby copy in a second zone)."
  type        = bool
  default     = false
}

variable "db_backup_days" {
  description = "How long automatic database backups are kept. Production uses 30."
  type        = number
  default     = 7
}

variable "protect_data" {
  description = "True for production: blocks deletion and keeps a final database snapshot."
  type        = bool
  default     = false
}

variable "api_cpu" {
  type    = number
  default = 512
}

variable "api_memory" {
  type    = number
  default = 1024
}

variable "api_desired_count" {
  description = "Production runs at least 2 so a deploy or a failure never takes the API down."
  type        = number
  default     = 1
}

variable "bootstrap_image_tag" {
  description = "Image tag the first task definition points at. The deploy workflow replaces it with the real build."
  type        = string
  default     = "bootstrap"
}

variable "certificate_arn" {
  description = "ACM certificate for HTTPS on the load balancer. Leave empty on first bring-up (HTTP only)."
  type        = string
  default     = ""
}

variable "public_api_url" {
  description = "Public address of the API once it has a domain name, e.g. https://api-staging.example.com"
  type        = string
  default     = ""
}

variable "web_origins" {
  description = "Websites allowed to call the API from a browser, e.g. [\"https://staging.example.com\"]."
  type        = list(string)
  default     = []
}

variable "meili_url" {
  description = "Meilisearch server (for example Meilisearch Cloud). Leave empty to search the database instead."
  type        = string
  default     = ""
}

variable "meili_master_key" {
  type      = string
  default   = ""
  sensitive = true
}

variable "allow_console_sms" {
  description = "Staging only, until an SMS provider is connected: sign-in codes are printed to the private API log."
  type        = bool
  default     = true
}
