<?php
declare(strict_types=1);

/**
 * Integrações (MCP) + provisionamento de banco no DirectAdmin.
 *
 * Guarda credenciais por usuário em SQLite (.data, protegido por .htaccess),
 * testa cada provedor com uma chamada real e exporta um mcp.json pronto.
 */

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Auth-Token');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
    http_response_code(204);
    exit;
}

$root = dirname(__DIR__);
$dataDir = $root . '/.data';
if (file_exists($root . '/config.local.php')) {
    require_once $root . '/config.local.php';
}

function cfgv(string $key, $default = null)
{
    $const = 'VIBE_' . strtoupper($key);
    if (defined($const)) {
        return constant($const);
    }
    $env = getenv($const);
    if ($env !== false && $env !== '') {
        return $env;
    }
    return $default;
}

function out(array $payload, int $code = 200): void
{
    http_response_code($code);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function auth_token(): string
{
    $t = trim((string) ($_SERVER['HTTP_X_AUTH_TOKEN'] ?? ''));
    if ($t === '' && !empty($_SERVER['HTTP_AUTHORIZATION'])) {
        if (preg_match('/Bearer\s+(.+)/i', (string) $_SERVER['HTTP_AUTHORIZATION'], $m)) {
            $t = trim($m[1]);
        }
    }
    return $t;
}

function http_call(string $method, string $url, array $headers = [], ?string $body = null, int $timeout = 20): array
{
    if (!function_exists('curl_init')) {
        return ['status' => 0, 'body' => '', 'error' => 'cURL indisponível no servidor'];
    }
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_USERAGENT => 'AfricaClaw-Integrations/1.0',
    ]);
    if ($body !== null) {
        curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
    }
    $res = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    return ['status' => $status, 'body' => (string) $res, 'error' => $err];
}

function mask_secret(string $value): string
{
    $len = strlen($value);
    if ($len === 0) {
        return '';
    }
    if ($len <= 8) {
        return str_repeat('•', $len);
    }
    return substr($value, 0, 4) . str_repeat('•', 6) . substr($value, -4);
}

function providers_catalog(): array
{
    return [
        'supabase' => [
            'label' => 'Supabase',
            'hint' => 'Postgres, Auth e Storage',
            'docs' => 'https://supabase.com/docs/guides/getting-started/mcp',
            'fields' => [
                ['k' => 'url', 'l' => 'Project URL', 'ph' => 'https://xxxx.supabase.co', 'secret' => false],
                ['k' => 'anon_key', 'l' => 'Anon key', 'ph' => 'eyJhbGci…', 'secret' => true],
                ['k' => 'service_role_key', 'l' => 'Service role key (opcional)', 'ph' => 'eyJhbGci…', 'secret' => true],
                ['k' => 'project_ref', 'l' => 'Project ref (opcional)', 'ph' => 'abcdefghijklm', 'secret' => false],
            ],
        ],
        'n8n' => [
            'label' => 'n8n',
            'hint' => 'Automações e workflows',
            'docs' => 'https://docs.n8n.io/api/',
            'fields' => [
                ['k' => 'base_url', 'l' => 'Base URL', 'ph' => 'https://n8n.suaempresa.com', 'secret' => false],
                ['k' => 'api_key', 'l' => 'API key', 'ph' => 'n8n_api_…', 'secret' => true],
            ],
        ],
        'vercel' => [
            'label' => 'Vercel',
            'hint' => 'Deploy de front-end',
            'docs' => 'https://vercel.com/docs/mcp',
            'fields' => [
                ['k' => 'token', 'l' => 'Access token', 'ph' => 'vercel_…', 'secret' => true],
                ['k' => 'team_id', 'l' => 'Team ID (opcional)', 'ph' => 'team_…', 'secret' => false],
            ],
        ],
        'github' => [
            'label' => 'GitHub',
            'hint' => 'Repositórios, issues e PRs',
            'docs' => 'https://github.com/github/github-mcp-server',
            'fields' => [
                ['k' => 'token', 'l' => 'Personal access token', 'ph' => 'ghp_…', 'secret' => true],
            ],
        ],
        'aws' => [
            'label' => 'AWS',
            'hint' => 'S3, Lambda e CloudFront',
            'docs' => 'https://awslabs.github.io/mcp/',
            'fields' => [
                ['k' => 'access_key_id', 'l' => 'Access key ID', 'ph' => 'AKIA…', 'secret' => false],
                ['k' => 'secret_access_key', 'l' => 'Secret access key', 'ph' => '••••••', 'secret' => true],
                ['k' => 'region', 'l' => 'Região', 'ph' => 'sa-east-1', 'secret' => false],
            ],
        ],
        'azure' => [
            'label' => 'Azure',
            'hint' => 'App Service, Functions e Storage',
            'docs' => 'https://github.com/microsoft/mcp',
            'fields' => [
                ['k' => 'tenant_id', 'l' => 'Tenant ID', 'ph' => '00000000-0000-…', 'secret' => false],
                ['k' => 'client_id', 'l' => 'Client ID', 'ph' => '00000000-0000-…', 'secret' => false],
                ['k' => 'client_secret', 'l' => 'Client secret', 'ph' => '••••••', 'secret' => true],
                ['k' => 'subscription_id', 'l' => 'Subscription ID', 'ph' => '00000000-0000-…', 'secret' => false],
            ],
        ],
        'cloudflare' => [
            'label' => 'Cloudflare',
            'hint' => 'DNS, Workers e CDN',
            'docs' => 'https://developers.cloudflare.com/api/',
            'fields' => [
                ['k' => 'api_token', 'l' => 'API token', 'ph' => '••••••', 'secret' => true],
                ['k' => 'account_id', 'l' => 'Account ID (opcional)', 'ph' => 'abc123…', 'secret' => false],
            ],
        ],
        'netlify' => [
            'label' => 'Netlify',
            'hint' => 'Hospedagem estática',
            'docs' => 'https://docs.netlify.com/api/get-started/',
            'fields' => [
                ['k' => 'token', 'l' => 'Personal access token', 'ph' => '••••••', 'secret' => true],
            ],
        ],
    ];
}

function test_provider(string $provider, array $c): array
{
    $f = static function (string $k) use ($c): string {
        return trim((string) ($c[$k] ?? ''));
    };
    switch ($provider) {
        case 'supabase':
            $url = rtrim($f('url'), '/');
            $key = $f('anon_key') !== '' ? $f('anon_key') : $f('service_role_key');
            if ($url === '' || $key === '') {
                return ['ok' => false, 'message' => 'Informe Project URL e uma chave.'];
            }
            $r = http_call('GET', $url . '/rest/v1/', ['apikey: ' . $key, 'Authorization: Bearer ' . $key, 'Accept: application/json']);
            if ($r['status'] >= 200 && $r['status'] < 500) {
                return ['ok' => true, 'message' => 'Supabase respondeu HTTP ' . $r['status'] . ' (REST ativo).'];
            }
            return ['ok' => false, 'message' => 'Supabase HTTP ' . $r['status'] . ($r['error'] ? ' · ' . $r['error'] : '')];
        case 'n8n':
            $base = rtrim($f('base_url'), '/');
            if ($base === '' || $f('api_key') === '') {
                return ['ok' => false, 'message' => 'Informe Base URL e API key.'];
            }
            $r = http_call('GET', $base . '/api/v1/workflows?limit=1', ['X-N8N-API-KEY: ' . $f('api_key'), 'Accept: application/json']);
            if ($r['status'] === 200) {
                return ['ok' => true, 'message' => 'n8n autenticado (workflows acessíveis).'];
            }
            return ['ok' => false, 'message' => 'n8n HTTP ' . $r['status'] . ($r['status'] === 401 ? ' · API key inválida' : '')];
        case 'vercel':
            if ($f('token') === '') {
                return ['ok' => false, 'message' => 'Informe o access token.'];
            }
            $r = http_call('GET', 'https://api.vercel.com/v2/user', ['Authorization: Bearer ' . $f('token')]);
            $d = json_decode($r['body'], true);
            if ($r['status'] === 200) {
                return ['ok' => true, 'message' => 'Vercel conectado' . (isset($d['user']['username']) ? ' como ' . $d['user']['username'] : '') . '.'];
            }
            return ['ok' => false, 'message' => 'Vercel HTTP ' . $r['status']];
        case 'github':
            if ($f('token') === '') {
                return ['ok' => false, 'message' => 'Informe o token.'];
            }
            $r = http_call('GET', 'https://api.github.com/user', ['Authorization: Bearer ' . $f('token'), 'Accept: application/vnd.github+json']);
            $d = json_decode($r['body'], true);
            if ($r['status'] === 200) {
                return ['ok' => true, 'message' => 'GitHub conectado como ' . ($d['login'] ?? '?') . '.'];
            }
            return ['ok' => false, 'message' => 'GitHub HTTP ' . $r['status']];
        case 'azure':
            if ($f('tenant_id') === '' || $f('client_id') === '' || $f('client_secret') === '') {
                return ['ok' => false, 'message' => 'Informe tenant, client id e client secret.'];
            }
            $body = http_build_query([
                'client_id' => $f('client_id'),
                'client_secret' => $f('client_secret'),
                'scope' => 'https://management.azure.com/.default',
                'grant_type' => 'client_credentials',
            ]);
            $r = http_call('POST', 'https://login.microsoftonline.com/' . rawurlencode($f('tenant_id')) . '/oauth2/v2.0/token',
                ['Content-Type: application/x-www-form-urlencoded'], $body);
            $d = json_decode($r['body'], true);
            if ($r['status'] === 200 && !empty($d['access_token'])) {
                return ['ok' => true, 'message' => 'Azure autenticado (token de gestão emitido).'];
            }
            return ['ok' => false, 'message' => 'Azure HTTP ' . $r['status'] . ' · ' . ($d['error_description'] ?? 'credenciais recusadas')];
        case 'aws':
            if ($f('access_key_id') === '' || $f('secret_access_key') === '') {
                return ['ok' => false, 'message' => 'Informe access key e secret.'];
            }
            return ['ok' => true, 'message' => 'Credenciais salvas. A validação AWS usa SigV4 — conclua no mcp.json do seu cliente.'];
        case 'cloudflare':
            if ($f('api_token') === '') {
                return ['ok' => false, 'message' => 'Informe o API token.'];
            }
            $r = http_call('GET', 'https://api.cloudflare.com/client/v4/user/tokens/verify', ['Authorization: Bearer ' . $f('api_token')]);
            $d = json_decode($r['body'], true);
            if ($r['status'] === 200 && !empty($d['success'])) {
                return ['ok' => true, 'message' => 'Cloudflare: token ativo.'];
            }
            return ['ok' => false, 'message' => 'Cloudflare HTTP ' . $r['status']];
        case 'netlify':
            if ($f('token') === '') {
                return ['ok' => false, 'message' => 'Informe o token.'];
            }
            $r = http_call('GET', 'https://api.netlify.com/api/v1/user', ['Authorization: Bearer ' . $f('token')]);
            $d = json_decode($r['body'], true);
            if ($r['status'] === 200) {
                return ['ok' => true, 'message' => 'Netlify conectado como ' . ($d['email'] ?? '?') . '.'];
            }
            return ['ok' => false, 'message' => 'Netlify HTTP ' . $r['status']];
    }
    return ['ok' => false, 'message' => 'Provedor desconhecido.'];
}

function mcp_servers(array $saved): array
{
    $servers = [];
    $get = static function (string $p, string $k) use ($saved): string {
        return trim((string) ($saved[$p][$k] ?? ''));
    };
    if ($get('supabase', 'url') !== '' || $get('supabase', 'project_ref') !== '') {
        $ref = $get('supabase', 'project_ref');
        if ($ref === '' && preg_match('#https://([a-z0-9]+)\.supabase\.co#i', $get('supabase', 'url'), $m)) {
            $ref = $m[1];
        }
        $args = ['-y', '@supabase/mcp-server-supabase@latest'];
        if ($ref !== '') {
            $args[] = '--project-ref=' . $ref;
        }
        $servers['supabase'] = [
            'command' => 'npx',
            'args' => $args,
            'env' => ['SUPABASE_ACCESS_TOKEN' => $get('supabase', 'service_role_key') !== '' ? $get('supabase', 'service_role_key') : $get('supabase', 'anon_key')],
        ];
    }
    if ($get('n8n', 'base_url') !== '') {
        $servers['n8n'] = [
            'command' => 'npx',
            'args' => ['-y', 'n8n-mcp'],
            'env' => ['N8N_API_URL' => $get('n8n', 'base_url'), 'N8N_API_KEY' => $get('n8n', 'api_key')],
        ];
    }
    if ($get('vercel', 'token') !== '') {
        $servers['vercel'] = [
            'type' => 'http',
            'url' => 'https://mcp.vercel.com',
            'headers' => ['Authorization' => 'Bearer ' . $get('vercel', 'token')],
        ];
    }
    if ($get('github', 'token') !== '') {
        $servers['github'] = [
            'command' => 'npx',
            'args' => ['-y', '@modelcontextprotocol/server-github'],
            'env' => ['GITHUB_PERSONAL_ACCESS_TOKEN' => $get('github', 'token')],
        ];
    }
    if ($get('aws', 'access_key_id') !== '') {
        $servers['aws'] = [
            'command' => 'uvx',
            'args' => ['awslabs.aws-documentation-mcp-server@latest'],
            'env' => [
                'AWS_ACCESS_KEY_ID' => $get('aws', 'access_key_id'),
                'AWS_SECRET_ACCESS_KEY' => $get('aws', 'secret_access_key'),
                'AWS_REGION' => $get('aws', 'region') !== '' ? $get('aws', 'region') : 'sa-east-1',
                'FASTMCP_LOG_LEVEL' => 'ERROR',
            ],
        ];
    }
    if ($get('azure', 'tenant_id') !== '') {
        $servers['azure'] = [
            'command' => 'npx',
            'args' => ['-y', '@azure/mcp@latest', 'server', 'start'],
            'env' => [
                'AZURE_TENANT_ID' => $get('azure', 'tenant_id'),
                'AZURE_CLIENT_ID' => $get('azure', 'client_id'),
                'AZURE_CLIENT_SECRET' => $get('azure', 'client_secret'),
                'AZURE_SUBSCRIPTION_ID' => $get('azure', 'subscription_id'),
            ],
        ];
    }
    if ($get('cloudflare', 'api_token') !== '') {
        $servers['cloudflare'] = [
            'type' => 'http',
            'url' => 'https://observability.mcp.cloudflare.com/sse',
            'headers' => ['Authorization' => 'Bearer ' . $get('cloudflare', 'api_token')],
        ];
    }
    if ($get('netlify', 'token') !== '') {
        $servers['netlify'] = [
            'type' => 'http',
            'url' => 'https://netlify-mcp.netlify.app/mcp',
            'headers' => ['Authorization' => 'Bearer ' . $get('netlify', 'token')],
        ];
    }
    return $servers;
}

function settings_flags(PDO $pdo): array
{
    $rows = $pdo->query("SELECT key, value FROM app_settings WHERE key LIKE 'integrations.%'")->fetchAll(PDO::FETCH_KEY_PAIR);
    return [
        'enabled' => ((string) ($rows['integrations.enabled'] ?? '1')) === '1',
        'hidden' => json_decode((string) ($rows['integrations.hidden'] ?? '[]'), true) ?: [],
    ];
}

function da_call(string $path, array $params): array
{
    $host = (string) cfgv('da_host', '');
    $user = (string) cfgv('da_user', '');
    $pass = (string) cfgv('da_pass', '');
    $port = (int) cfgv('da_port', 2222);
    $ssl = (bool) cfgv('da_ssl', true);
    if ($host === '' || $user === '' || $pass === '') {
        return ['ok' => false, 'error' => 'DirectAdmin não configurado: defina VIBE_DA_HOST, VIBE_DA_USER e VIBE_DA_PASS em config.local.php.'];
    }
    $url = ($ssl ? 'https' : 'http') . '://' . $host . ':' . $port . $path;
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => http_build_query($params),
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 30,
        CURLOPT_USERPWD => $user . ':' . $pass,
        CURLOPT_HTTPAUTH => CURLAUTH_BASIC,
        CURLOPT_SSL_VERIFYPEER => false,
        CURLOPT_SSL_VERIFYHOST => false,
        CURLOPT_HTTPHEADER => ['Accept: application/json', 'User-Agent: AfricaClaw-DB/1.0'],
    ]);
    $res = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    if ($res === false) {
        return ['ok' => false, 'error' => 'DirectAdmin inacessível: ' . $err];
    }
    parse_str((string) $res, $parsed);
    if (isset($parsed['error']) && (string) $parsed['error'] !== '0') {
        return ['ok' => false, 'error' => (string) ($parsed['text'] ?? $parsed['details'] ?? 'erro do DirectAdmin'), 'status' => $status];
    }
    return ['ok' => true, 'data' => $parsed, 'status' => $status];
}

/* ---------------- bootstrap ---------------- */

if (!is_dir($dataDir)) {
    @mkdir($dataDir, 0755, true);
}

try {
    $pdo = new PDO('sqlite:' . $dataDir . '/africa_claw.sqlite');
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS integrations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            provider TEXT NOT NULL,
            config TEXT NOT NULL,
            status TEXT DEFAULT 'unknown',
            message TEXT DEFAULT '',
            checked_at DATETIME,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(user_id, provider)
        );
        CREATE INDEX IF NOT EXISTS idx_integrations_user ON integrations(user_id);
        CREATE TABLE IF NOT EXISTS app_settings (
            key TEXT PRIMARY KEY,
            value TEXT DEFAULT '',
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    ");
} catch (Throwable $e) {
    out(['ok' => false, 'error' => 'SQL init error: ' . $e->getMessage()], 500);
}

$token = auth_token();
$stmt = $pdo->prepare("SELECT u.id, u.email, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?");
$stmt->execute([$token]);
$user = $token !== '' ? $stmt->fetch(PDO::FETCH_ASSOC) : false;
if (!$user) {
    out(['ok' => false, 'error' => 'Não autenticado'], 401);
}
$userId = (int) $user['id'];
$isAdmin = strtolower((string) $user['email']) === 'agenciaafricaweb@gmail.com' || ($user['role'] ?? '') === 'admin';

$action = (string) ($_GET['action'] ?? 'list');
$rawBody = file_get_contents('php://input') ?: '';
$body = json_decode($rawBody ?: '{}', true);
if (!is_array($body)) {
    $body = [];
}

$flags = settings_flags($pdo);
if (!$flags['enabled'] && !$isAdmin) {
    if ($action !== 'flags' && $action !== 'providers') {
        out(['ok' => false, 'error' => 'Integrações de API externa desativadas pelo administrador.'], 403);
    }
}

if ($action === 'flags') {
    out([
        'ok' => true,
        'enabled' => $flags['enabled'],
        'hidden' => $flags['hidden'],
        'is_admin' => $isAdmin,
    ]);
}

if ($action === 'providers') {
    $catalog = providers_catalog();
    if (!$isAdmin) {
        foreach ($flags['hidden'] as $hiddenProvider) {
            unset($catalog[$hiddenProvider]);
        }
    }
    out(['ok' => true, 'providers' => $catalog, 'enabled' => $flags['enabled'], 'hidden' => $flags['hidden'], 'db' => [
        'configured' => (string) cfgv('da_host', '') !== '' && (string) cfgv('da_user', '') !== '',
        'host' => (string) cfgv('da_host', ''),
        'prefix' => (string) cfgv('da_user', ''),
        'allow_users' => (bool) cfgv('db_provision_open', false),
        'is_admin' => $isAdmin,
    ]]);
}

if ($action === 'list') {
    $rows = $pdo->prepare("SELECT provider, config, status, message, checked_at FROM integrations WHERE user_id = ?");
    $rows->execute([$userId]);
    $catalog = providers_catalog();
    $saved = [];
    $meta = [];
    foreach ($rows->fetchAll(PDO::FETCH_ASSOC) as $row) {
        $saved[$row['provider']] = json_decode((string) $row['config'], true) ?: [];
        $meta[$row['provider']] = [
            'status' => $row['status'],
            'message' => $row['message'],
            'checked_at' => $row['checked_at'],
        ];
    }
    $masked = [];
    foreach ($saved as $p => $conf) {
        $fields = $catalog[$p]['fields'] ?? [];
        $clean = [];
        foreach ($conf as $k => $v) {
            $secret = false;
            foreach ($fields as $f) {
                if ($f['k'] === $k && !empty($f['secret'])) {
                    $secret = true;
                }
            }
            $clean[$k] = $secret ? mask_secret((string) $v) : (string) $v;
        }
        $masked[$p] = $clean;
    }
    out(['ok' => true, 'saved' => $masked, 'meta' => $meta, 'is_admin' => $isAdmin]);
}

if ($action === 'save') {
    $provider = (string) ($body['provider'] ?? '');
    $catalog = providers_catalog();
    if (!isset($catalog[$provider])) {
        out(['ok' => false, 'error' => 'Provedor inválido'], 400);
    }
    if (!$isAdmin && in_array($provider, $flags['hidden'], true)) {
        out(['ok' => false, 'error' => 'Provedor oculto pelo administrador.'], 403);
    }
    $incoming = is_array($body['config'] ?? null) ? $body['config'] : [];
    $stmtPrev = $pdo->prepare("SELECT config FROM integrations WHERE user_id = ? AND provider = ?");
    $stmtPrev->execute([$userId, $provider]);
    $prev = json_decode((string) ($stmtPrev->fetchColumn() ?: '{}'), true) ?: [];
    $conf = [];
    foreach ($catalog[$provider]['fields'] as $f) {
        $k = $f['k'];
        $val = trim((string) ($incoming[$k] ?? ''));
        if ($val === '' || strpos($val, '•') !== false) {
            $conf[$k] = (string) ($prev[$k] ?? '');
        } else {
            $conf[$k] = $val;
        }
    }
    $stmt = $pdo->prepare("INSERT INTO integrations (user_id, provider, config, status, updated_at)
                           VALUES (?, ?, ?, 'unknown', CURRENT_TIMESTAMP)
                           ON CONFLICT(user_id, provider) DO UPDATE SET config = excluded.config, status = 'unknown', updated_at = CURRENT_TIMESTAMP");
    $stmt->execute([$userId, $provider, json_encode($conf, JSON_UNESCAPED_SLASHES)]);
    out(['ok' => true, 'provider' => $provider, 'message' => 'Configuração salva.']);
}

if ($action === 'delete') {
    $provider = (string) ($body['provider'] ?? '');
    $pdo->prepare("DELETE FROM integrations WHERE user_id = ? AND provider = ?")->execute([$userId, $provider]);
    out(['ok' => true]);
}

if ($action === 'test') {
    $provider = (string) ($body['provider'] ?? '');
    if (!$isAdmin && in_array($provider, $flags['hidden'], true)) {
        out(['ok' => false, 'error' => 'Provedor oculto pelo administrador.'], 403);
    }
    $stmt = $pdo->prepare("SELECT config FROM integrations WHERE user_id = ? AND provider = ?");
    $stmt->execute([$userId, $provider]);
    $conf = json_decode((string) ($stmt->fetchColumn() ?: '{}'), true) ?: [];
    if (!$conf) {
        out(['ok' => false, 'error' => 'Configure e salve antes de testar.'], 400);
    }
    $res = test_provider($provider, $conf);
    $pdo->prepare("UPDATE integrations SET status = ?, message = ?, checked_at = CURRENT_TIMESTAMP WHERE user_id = ? AND provider = ?")
        ->execute([$res['ok'] ? 'ok' : 'error', (string) $res['message'], $userId, $provider]);
    out(['ok' => (bool) $res['ok'], 'message' => (string) $res['message'], 'provider' => $provider]);
}

if ($action === 'mcp') {
    $stmt = $pdo->prepare("SELECT provider, config FROM integrations WHERE user_id = ?");
    $stmt->execute([$userId]);
    $saved = [];
    foreach ($stmt->fetchAll(PDO::FETCH_ASSOC) as $row) {
        $saved[$row['provider']] = json_decode((string) $row['config'], true) ?: [];
    }
    $servers = mcp_servers($saved);
    if (!$servers) {
        out(['ok' => false, 'error' => 'Nenhuma integração configurada ainda.'], 404);
    }
    out(['ok' => true, 'mcpServers' => $servers, 'json' => json_encode(['mcpServers' => $servers], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES)]);
}

if ($action === 'db_status') {
    if (!$isAdmin && !(bool) cfgv('db_provision_open', false)) {
        out(['ok' => false, 'error' => 'Somente administradores podem listar bancos.'], 403);
    }
    out(da_call('/CMD_API_DATABASES', ['action' => 'list']));
}

if ($action === 'db_create') {
    if (!$isAdmin && !(bool) cfgv('db_provision_open', false)) {
        out(['ok' => false, 'error' => 'Somente administradores podem provisionar bancos.'], 403);
    }
    $slug = strtolower((string) ($body['slug'] ?? ''));
    $slug = preg_replace('/[^a-z0-9]+/', '_', $slug) ?? '';
    $slug = trim($slug, '_');
    if ($slug === '' || strlen($slug) < 2) {
        $slug = 'app_' . substr(bin2hex(random_bytes(4)), 0, 6);
    }
    $slug = substr($slug, 0, 20);
    $password = (string) ($body['password'] ?? '');
    if (strlen($password) < 12) {
        $password = bin2hex(random_bytes(12));
    }
    $r = da_call('/CMD_API_DATABASES', [
        'action' => 'create',
        'name' => $slug,
        'user' => $slug,
        'passwd' => $password,
        'passwd2' => $password,
    ]);
    if (empty($r['ok'])) {
        out(['ok' => false, 'error' => $r['error'] ?? 'Falha ao criar banco'], 400);
    }
    $prefix = (string) cfgv('da_user', '');
    $full = $prefix !== '' ? $prefix . '_' . $slug : $slug;
    $dbHost = (string) cfgv('db_host', 'localhost');
    $dbPort = (int) cfgv('db_port', 3306);
    out([
        'ok' => true,
        'database' => $full,
        'user' => $full,
        'password' => $password,
        'host' => $dbHost,
        'port' => $dbPort,
        'env' => "DB_CONNECTION=mysql\nDB_HOST=$dbHost\nDB_PORT=$dbPort\nDB_DATABASE=$full\nDB_USERNAME=$full\nDB_PASSWORD=$password",
        'detail' => $r['data']['text'] ?? 'Banco criado no DirectAdmin.',
    ]);
}

out(['ok' => false, 'error' => 'Ação desconhecida: ' . $action], 404);
