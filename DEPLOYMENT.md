# Deployment Guide

## Prerequisites

This project uses [Fly.io](https://fly.io) for hosting the backend API and Typesense search service.

### Required Accounts and Tools

1. **Fly.io Account**: Sign up at https://fly.io/
2. **Fly.io CLI**: Install from https://fly.io/docs/hands-on/install-flyctl/
3. **GitHub Repository Secrets**: Configure the `FLY_API_TOKEN` secret

## First-Time Setup

### 1. Get Your Fly.io API Token

1. Log in to Fly.io: `flyctl auth login`
2. Create a personal access token at https://fly.io/user/personal_access_tokens
3. Click "Create Token" and give it a descriptive name (e.g., "GitHub Actions - Dinner Droid")
4. Copy the generated token (you'll only see it once!)

### 2. Configure GitHub Secrets

#### Option A: Repository-level Secret (Recommended)

1. Go to your repository on GitHub
2. Navigate to **Settings** → **Secrets and variables** → **Actions**
3. Click **New repository secret**
4. Set:
   - **Name**: `FLY_API_TOKEN`
   - **Value**: Paste your Fly.io API token
5. Click **Add secret**

#### Option B: Environment-level Secret

1. Go to your repository on GitHub
2. Navigate to **Settings** → **Environments**
3. Click on the **production** environment (create it if it doesn't exist)
4. Under **Environment secrets**, click **Add secret**
5. Set:
   - **Name**: `FLY_API_TOKEN`
   - **Value**: Paste your Fly.io API token
6. Click **Add secret**

### 3. Create Fly.io Applications

#### Backend Application

```bash
cd backend
flyctl apps create dinner-droid
flyctl volumes create dinner_droid_data --region lhr --size 1 -a dinner-droid
```

#### Typesense Application (Optional)

```bash
cd backend
flyctl apps create dinner-droid-typesense
flyctl volumes create typesense_data --region lhr --size 1 -a dinner-droid-typesense

# Generate a strong random key for Typesense
TYPESENSE_KEY=$(openssl rand -base64 32)
flyctl secrets set TYPESENSE_API_KEY="$TYPESENSE_KEY" -a dinner-droid-typesense
flyctl secrets set TYPESENSE_API_KEY="$TYPESENSE_KEY" -a dinner-droid
```

### 4. Set Additional Backend Secrets

```bash
cd backend
flyctl secrets set \
  FRONTEND_ORIGIN="https://your-frontend-domain.com" \
  -a dinner-droid
```

## Automatic Deployments

### Backend Deployment

The backend automatically deploys to Fly.io when:

- Code is pushed to the `main` branch
- Changes are made to files in the `backend/` directory or the workflow file

The deployment workflow:

1. ✅ Validates that `FLY_API_TOKEN` is configured
2. ⚙️ Builds the backend Docker image on Fly.io's remote builder
3. 🚀 Deploys to the `dinner-droid` app

### Manual Deployment

You can manually trigger deployments from the GitHub Actions tab:

1. Go to **Actions** → **Deploy Backend to Fly.io**
2. Click **Run workflow**
3. Optionally check "Also deploy Typesense?" to deploy both services

Or deploy locally:

```bash
cd backend
flyctl deploy --remote-only
```

## Troubleshooting

### "unauthorized" Error During Deployment

**Symptom**: CI fails with `Error: unauthorized (Request ID: ...)`

**Cause**: The `FLY_API_TOKEN` secret is not configured or has expired.

**Solution**:
1. Verify the secret exists: **Settings** → **Secrets and variables** → **Actions**
2. If missing, follow [step 2 above](#2-configure-github-secrets)
3. If present, generate a new token and update the secret (tokens may expire)

### Configuration Validation Errors

**Symptom**: `flyctl` reports invalid configuration

**Solution**:
1. Verify `fly.toml` syntax in the `backend/` directory
2. Run `flyctl config validate` locally to check for issues
3. Ensure the app name matches your Fly.io app: `app = "dinner-droid"`

### Volume Mount Issues

**Symptom**: Database or Typesense data is lost after deployment

**Solution**:
1. Check that volumes exist: `flyctl volumes list -a dinner-droid`
2. If missing, create them (see [step 3 above](#3-create-flyio-applications))
3. Verify the mount configuration in `fly.toml`:
   ```toml
   [mounts]
     source = "dinner_droid_data"
     destination = "/data"
   ```

### Checking Deployment Status

```bash
# View app status
flyctl status -a dinner-droid

# View recent logs
flyctl logs -a dinner-droid

# SSH into the running machine
flyctl ssh console -a dinner-droid

# Check database file
flyctl ssh console -a dinner-droid -C "ls -lh /data"
```

## Production Checklist

Before going live, ensure:

- [ ] `FLY_API_TOKEN` secret is configured in GitHub
- [ ] Fly.io apps are created (`dinner-droid`, `dinner-droid-typesense`)
- [ ] Volumes are created and mounted correctly
- [ ] `FRONTEND_ORIGIN` secret is set to your production frontend URL
- [ ] `TYPESENSE_API_KEY` is set (if using Typesense)
- [ ] Backend health check passes: `curl https://dinner-droid.fly.dev/health`
- [ ] CORS is configured correctly for your frontend domain
- [ ] Database migrations have run successfully
- [ ] SSL/TLS certificates are auto-provisioned by Fly.io

## Additional Resources

- [Fly.io Documentation](https://fly.io/docs/)
- [Fly.io Postgres Guide](https://fly.io/docs/postgres/)
- [GitHub Actions Secrets](https://docs.github.com/en/actions/security-guides/encrypted-secrets)
- [Typesense Documentation](https://typesense.org/docs/)
