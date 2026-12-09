$ErrorActionPreference = 'Stop'

$containerName = 'vendora-mysql'
$volumeName = 'vendora-mysql-data'
$containerLabel = 'com.vendora.local-mysql=3366'
$schemaPath = Join-Path $PSScriptRoot '..\sql\schema.sql'

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw 'Docker CLI was not found. Install and start Docker Desktop, then run this script again.'
}

$dockerOs = docker info --format '{{.OSType}}'
if ($LASTEXITCODE -ne 0 -or $dockerOs -ne 'linux') {
    throw 'Start Docker Desktop in Linux containers mode before running this script.'
}

$existing = docker ps --all --filter "name=^/$containerName$" --format '{{.Names}}'
if ($LASTEXITCODE -ne 0) { throw 'Could not list Docker containers.' }

if ($existing) {
    $managed = docker ps --all --filter "name=^/$containerName$" --filter "label=$containerLabel" --format '{{.Names}}'
    if ($LASTEXITCODE -ne 0 -or $managed -ne $containerName) {
        throw "Container '$containerName' already exists without this script's label."
    }
} else {
    $secret = Read-Host 'Enter the MySQL password for vendora (you will use it as DB_PASSWORD)' -AsSecureString
    if ($secret.Length -eq 0) { throw 'An application database password is required.' }

    $previousPassword = [Environment]::GetEnvironmentVariable('MYSQL_PASSWORD', 'Process')
    $previousRootPassword = [Environment]::GetEnvironmentVariable('MYSQL_ROOT_PASSWORD', 'Process')
    $healthCommand = 'MYSQL_PWD=$MYSQL_PASSWORD mysql --protocol=TCP -h 127.0.0.1 -u $MYSQL_USER $MYSQL_DATABASE -e ''SELECT 1 FROM privacy_requests LIMIT 0'''
    $createArgs = @(
        'create', '--name', $containerName,
        '--label', $containerLabel,
        '--restart', 'unless-stopped',
        '--publish', '127.0.0.1:3366:3306',
        '--mount', "type=volume,source=$volumeName,target=/var/lib/mysql",
        '--env', 'MYSQL_DATABASE=vendora_b2b',
        '--env', 'MYSQL_USER=vendora',
        '--env', 'MYSQL_ROOT_HOST=localhost',
        '--env', 'MYSQL_PASSWORD',
        '--env', 'MYSQL_ROOT_PASSWORD',
        '--health-cmd', $healthCommand,
        '--health-interval', '3s',
        '--health-timeout', '3s',
        '--health-retries', '3',
        '--health-start-period', '60s',
        'mysql:8.4'
    )
    try {
        $env:MYSQL_PASSWORD = [pscredential]::new('vendora', $secret).GetNetworkCredential().Password
        $env:MYSQL_ROOT_PASSWORD = [Guid]::NewGuid().ToString('N')
        docker @createArgs | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Could not create the MySQL container.' }
    } finally {
        $env:MYSQL_PASSWORD = $previousPassword
        $env:MYSQL_ROOT_PASSWORD = $previousRootPassword
        $secret.Dispose()
    }
}

$running = docker inspect --format '{{.State.Running}}' $containerName
if ($LASTEXITCODE -ne 0) { throw "Could not inspect '$containerName'." }
if ($running -ne 'true') {
    docker cp $schemaPath "${containerName}:/docker-entrypoint-initdb.d/01-schema.sql"
    if ($LASTEXITCODE -ne 0) { throw 'Could not copy the project schema into the container.' }

    docker start $containerName | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not start MySQL. Check whether port 3366 is already in use.' }
}

Write-Host 'Waiting for MySQL and the project schema...'
$deadline = (Get-Date).AddMinutes(2)
do {
    $health = docker inspect --format '{{.State.Health.Status}}' $containerName
    if ($LASTEXITCODE -ne 0) { throw "Could not inspect '$containerName'." }
    if ($health -eq 'healthy') {
        Write-Host 'MySQL is ready at 127.0.0.1:3366. Database: vendora_b2b. User: vendora.'
        return
    }
    if ($health -eq 'unhealthy') { break }
    Start-Sleep -Seconds 2
} while ((Get-Date) -lt $deadline)

throw "MySQL did not become ready. Run: docker logs $containerName"
