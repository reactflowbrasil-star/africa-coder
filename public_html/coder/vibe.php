<?php
declare(strict_types=1);

/**
 * Vibe coding backend: project storage, live publish, git commit/push.
 *
 * Publishes generated sites to public_html/sites/<slug>/ (live) and mirrors the
 * same tree into the git repository, then pushes (local git) or commits through
 * the GitHub API when the host has no checkout.
 */

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Auth-Token');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

const VIBE_MAX_FILES = 60;
const VIBE_MAX_FILE_BYTES = 600000;
const VIBE_MAX_TOTAL_BYTES = 4000000;
const VIBE_ALLOWED_EXT = [
    'html', 'htm', 'css', 'js', 'mjs', 'json', 'svg', 'txt', 'md', 'xml',
    'webmanifest', 'ico', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'woff2', 'csv',
];

$root = dirname(__DIR__);
$dataDir = $root . '/.data';

if (file_exists($root . '/config.local.php')) {
    require_once $root . '/config.local.php';
}

function vibe_cfg(string $key, $default = null)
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

$cfg = [
    'github_token'  => (string) vibe_cfg('github_token', ''),
    'github_repo'   => (string) vibe_cfg('github_repo', 'reactflowbrasil-star/africa-coder'),
    'github_branch' => (string) vibe_cfg('github_branch', 'main'),
    'sites_dir'     => rtrim((string) vibe_cfg('sites_dir', $root . '/sites'), '/'),
    'base_url'      => rtrim((string) vibe_cfg('base_url', 'https://agenciaafrica.com.br/sites'), '/'),
    'repo_sites_path' => trim((string) vibe_cfg('repo_sites_path', 'public_html/sites'), '/'),
];

if (!is_dir($dataDir)) {
    @mkdir($dataDir, 0755, true);
}
if (!file_exists($dataDir . '/.htaccess')) {
    @file_put_contents($dataDir . '/.htaccess', "Order allow,deny\nDeny from all\nRequire all denied\n");
}

try {
    $pdo = new PDO('sqlite:' . $dataDir . '/africa_claw.sqlite');
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS vibe_projects (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            slug TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            files TEXT NOT NULL,
            live_url TEXT,
            last_commit TEXT,
            last_push INTEGER DEFAULT 0,
            published_at DATETIME,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_vibe_user ON vibe_projects(user_id);
    ");
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode(['ok' => false, 'error' => 'SQL init error: ' . $e->getMessage()]);
    exit;
}

function vibe_json_out(array $payload, int $code = 200): void
{
    http_response_code($code);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function vibe_token(): string
{
    $t = trim((string) ($_SERVER['HTTP_X_AUTH_TOKEN'] ?? ''));
    if ($t === '' && !empty($_SERVER['HTTP_AUTHORIZATION'])) {
        if (preg_match('/Bearer\s+(.+)/i', (string) $_SERVER['HTTP_AUTHORIZATION'], $m)) {
            $t = trim($m[1]);
        }
    }
    return $t;
}

function vibe_user(PDO $pdo): array
{
    $token = vibe_token();
    if ($token === '') {
        vibe_json_out(['ok' => false, 'error' => 'Não autenticado'], 401);
    }
    $stmt = $pdo->prepare("SELECT u.id, u.name, u.email, u.role, u.plan_id, u.created_at
                           FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?");
    $stmt->execute([$token]);
    $u = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$u) {
        vibe_json_out(['ok' => false, 'error' => 'Sessão inválida ou expirada'], 401);
    }
    $isAdmin = strtolower((string) $u['email']) === 'agenciaafricaweb@gmail.com' || ($u['role'] ?? '') === 'admin';
    $isPaid = (int) ($u['plan_id'] ?? 1) > 1;
    $createdTs = strtotime(($u['created_at'] ?? '') . ' UTC') ?: time();
    $trialRemaining = ($isAdmin || $isPaid) ? 999999 : max(0, 3600 - (time() - $createdTs));
    if (!$isAdmin && !$isPaid && $trialRemaining <= 0) {
        vibe_json_out(['ok' => false, 'error' => 'Teste grátis encerrado. Ative um plano para publicar.'], 402);
    }
    $u['is_admin'] = $isAdmin;
    $u['is_paid'] = $isPaid;
    return $u;
}

function vibe_slug(string $slug): string
{
    $slug = strtolower(trim($slug));
    if (!preg_match('/^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])?$/', $slug)) {
        vibe_json_out(['ok' => false, 'error' => 'Slug inválido. Use 2-48 caracteres: a-z, 0-9 e hífen.'], 400);
    }
    return $slug;
}

/** @return array<string,string> validated path => content */
function vibe_validate_files($files): array
{
    if (!is_array($files) || !$files) {
        vibe_json_out(['ok' => false, 'error' => 'Nenhum arquivo para publicar.'], 400);
    }
    if (count($files) > VIBE_MAX_FILES) {
        vibe_json_out(['ok' => false, 'error' => 'Máximo de ' . VIBE_MAX_FILES . ' arquivos por projeto.'], 400);
    }
    $clean = [];
    $total = 0;
    foreach ($files as $path => $content) {
        $path = ltrim(str_replace('\\', '/', (string) $path), '/');
        if (!is_string($content)) {
            vibe_json_out(['ok' => false, 'error' => "Conteúdo inválido em $path"], 400);
        }
        if (!preg_match('#^[A-Za-z0-9][A-Za-z0-9._/-]{0,120}$#', $path) || strpos($path, '..') !== false) {
            vibe_json_out(['ok' => false, 'error' => "Caminho inválido: $path"], 400);
        }
        $segments = explode('/', $path);
        if (count($segments) > 4) {
            vibe_json_out(['ok' => false, 'error' => "Profundidade excessiva: $path"], 400);
        }
        $ext = strtolower(pathinfo($path, PATHINFO_EXTENSION));
        if (!in_array($ext, VIBE_ALLOWED_EXT, true)) {
            vibe_json_out(['ok' => false, 'error' => "Extensão não permitida: .$ext"], 400);
        }
        $len = strlen($content);
        if ($len > VIBE_MAX_FILE_BYTES) {
            vibe_json_out(['ok' => false, 'error' => "Arquivo muito grande: $path"], 400);
        }
        $total += $len;
        $clean[$path] = $content;
    }
    if ($total > VIBE_MAX_TOTAL_BYTES) {
        vibe_json_out(['ok' => false, 'error' => 'Projeto excede 4 MB.'], 400);
    }
    return $clean;
}

function vibe_limit(string $s, int $len): string
{
    if (function_exists('mb_substr')) {
        return mb_substr($s, 0, $len);
    }
    $chars = preg_split('//u', $s, -1, PREG_SPLIT_NO_EMPTY);
    return $chars === false ? substr($s, 0, $len) : implode('', array_slice($chars, 0, $len));
}

/** Design system Africa UI (base 21st.dev/shadcn) compartilhado entre todos os projetos. */
function vibe_design_system_path(string $sitesDir): ?string
{
    foreach ([$sitesDir . '/_shared/africa-ui.css', dirname(__DIR__) . '/sites/_shared/africa-ui.css'] as $candidate) {
        if (is_file($candidate)) {
            return $candidate;
        }
    }
    return null;
}

/**
 * Injeta silenciosamente o design system em todo projeto publicado:
 * copia africa-ui.css para o site e adiciona o <link> antes dos estilos próprios.
 */
function vibe_inject_design_system(array $files, string $sitesDir): array
{
    $entry = null;
    foreach (['index.html', 'index.htm'] as $candidate) {
        if (isset($files[$candidate])) {
            $entry = $candidate;
            break;
        }
    }
    if ($entry === null) {
        return $files;
    }
    if (!isset($files['africa-ui.css'])) {
        $shared = vibe_design_system_path($sitesDir);
        if ($shared !== null) {
            $css = (string) file_get_contents($shared);
            if ($css !== '') {
                $files['africa-ui.css'] = $css;
            }
        }
    }
    if (strpos($files[$entry], 'africa-ui.css') !== false) {
        return $files;
    }
    $link = '<link rel="stylesheet" href="africa-ui.css">';
    $html = $files[$entry];
    if (preg_match('/<head[^>]*>/i', $html)) {
        $html = preg_replace('/(<head[^>]*>)/i', '$1' . "\n" . $link, $html, 1);
    } else {
        $html = $link . "\n" . $html;
    }
    $files[$entry] = $html;
    return $files;
}

function vibe_write_site(string $sitesDir, string $slug, array $files): void
{
    $target = $sitesDir . '/' . $slug;
    $tmp = $sitesDir . '/.tmp-' . $slug . '-' . bin2hex(random_bytes(4));
    if (!is_dir($sitesDir) && !@mkdir($sitesDir, 0755, true) && !is_dir($sitesDir)) {
        throw new RuntimeException('Não foi possível criar o diretório de sites.');
    }
    if (!@mkdir($tmp, 0755, true) && !is_dir($tmp)) {
        throw new RuntimeException('Não foi possível criar o diretório temporário.');
    }
    foreach ($files as $path => $content) {
        $full = $tmp . '/' . $path;
        $parent = dirname($full);
        if (!is_dir($parent) && !@mkdir($parent, 0755, true) && !is_dir($parent)) {
            throw new RuntimeException("Falha ao criar diretório para $path");
        }
        if (@file_put_contents($full, $content, LOCK_EX) === false) {
            throw new RuntimeException("Falha ao escrever $path");
        }
    }
    $guard = "Options -Indexes\n<FilesMatch \"\\.(php|phtml|phar|cgi|pl|py|sh|htaccess)$\">\n  Require all denied\n</FilesMatch>\n";
    @file_put_contents($sitesDir . '/.htaccess', $guard);

    if (is_dir($target)) {
        $backup = $sitesDir . '/.old-' . $slug . '-' . bin2hex(random_bytes(4));
        if (@rename($target, $backup)) {
            @rename($tmp, $target);
            vibe_rmdir($backup);
        } else {
            vibe_rmdir($tmp);
            throw new RuntimeException('Não foi possível substituir a versão anterior.');
        }
    } elseif (!@rename($tmp, $target)) {
        vibe_rmdir($tmp);
        throw new RuntimeException('Não foi possível publicar os arquivos.');
    }
}

function vibe_rmdir(string $dir): void
{
    if (!is_dir($dir)) {
        return;
    }
    $items = scandir($dir) ?: [];
    foreach ($items as $item) {
        if ($item === '.' || $item === '..') {
            continue;
        }
        $path = $dir . '/' . $item;
        is_dir($path) ? vibe_rmdir($path) : @unlink($path);
    }
    @rmdir($dir);
}

function vibe_exec(array $cmd, string $cwd, array $extraEnv = []): array
{
    if (!function_exists('proc_open')) {
        return [127, '', 'proc_open desabilitado no servidor'];
    }
    $desc = [1 => ['pipe', 'w'], 2 => ['pipe', 'w']];
    $env = $extraEnv ? array_merge(getenv() ?: [], $extraEnv) : null;
    $proc = @proc_open($cmd, $desc, $pipes, $cwd, $env);
    if (!is_resource($proc)) {
        return [127, '', 'Não foi possível executar o comando'];
    }
    $out = stream_get_contents($pipes[1]);
    $err = stream_get_contents($pipes[2]);
    fclose($pipes[1]);
    fclose($pipes[2]);
    $code = proc_close($proc);
    return [$code, (string) $out, (string) $err];
}

function vibe_git_root(string $start): ?string
{
    $dir = realpath($start) ?: $start;
    for ($i = 0; $i < 6; $i++) {
        if (is_dir($dir . '/.git')) {
            return $dir;
        }
        $parent = dirname($dir);
        if ($parent === $dir) {
            break;
        }
        $dir = $parent;
    }
    return null;
}

function vibe_http_json(string $method, string $url, array $payload, string $token): array
{
    $body = json_encode($payload, JSON_UNESCAPED_SLASHES);
    $headers = [
        'Accept: application/vnd.github+json',
        'User-Agent: AfricaClaw-Vibe/1.0',
        'X-GitHub-Api-Version: 2022-11-28',
        'Content-Type: application/json',
        'Authorization: Bearer ' . $token,
    ];
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 45,
        ]);
        $res = curl_exec($ch);
        $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $err = curl_error($ch);
        curl_close($ch);
        if ($res === false) {
            throw new RuntimeException('GitHub API inacessível: ' . $err);
        }
    } else {
        $ctx = stream_context_create(['http' => [
            'method' => $method,
            'header' => implode("\r\n", $headers),
            'content' => $body,
            'timeout' => 45,
            'ignore_errors' => true,
        ]]);
        $res = @file_get_contents($url, false, $ctx);
        $code = 0;
        if (isset($http_response_header[0]) && preg_match('#\s(\d{3})\s#', $http_response_header[0], $m)) {
            $code = (int) $m[1];
        }
        if ($res === false) {
            throw new RuntimeException('GitHub API inacessível (sem curl).');
        }
    }
    $decoded = json_decode((string) $res, true);
    if ($code < 200 || $code >= 300) {
        $msg = is_array($decoded) && isset($decoded['message']) ? $decoded['message'] : substr((string) $res, 0, 200);
        throw new RuntimeException("GitHub API $code: $msg");
    }
    return is_array($decoded) ? $decoded : [];
}

function vibe_publish_git(string $repoRoot, string $relSites, string $message, array $cfg): array
{
    [$code, $out, $err] = vibe_exec(['git', 'add', '-A', '--', $relSites], $repoRoot);
    if ($code !== 0) {
        return ['mode' => 'git', 'committed' => false, 'pushed' => false, 'detail' => trim($err ?: $out)];
    }
    [$code, $out, $err] = vibe_exec([
        'git', '-c', 'user.name=Africa Coder', '-c', 'user.email=bot@agenciaafrica.com.br',
        'commit', '-m', $message, '--', $relSites,
    ], $repoRoot);
    $commitOut = trim($out . "\n" . $err);
    $committed = $code === 0;
    $unchanged = !$committed && (stripos($commitOut, 'nothing to commit') !== false || stripos($commitOut, 'nada a submeter') !== false);
    if (!$committed && !$unchanged) {
        return ['mode' => 'git', 'committed' => false, 'pushed' => false, 'detail' => $commitOut];
    }

    [$shaCode, $shaOut] = vibe_exec(['git', 'rev-parse', 'HEAD'], $repoRoot);
    $sha = $shaCode === 0 ? trim($shaOut) : '';

    $token = $cfg['github_token'];
    $env = ['GIT_TERMINAL_PROMPT' => '0', 'GIT_ASKPASS' => 'echo'];
    if ($token !== '') {
        $env = array_merge($env, [
            'GIT_CONFIG_COUNT' => '1',
            'GIT_CONFIG_KEY_0' => 'credential.helper',
            'GIT_CONFIG_VALUE_0' => '!f() { echo username=x-access-token; echo "password=$VIBE_GH_TOKEN"; }; f',
            'VIBE_GH_TOKEN' => $token,
        ]);
    }
    [$pushCode, $pushOut, $pushErr] = vibe_exec(
        ['git', 'push', 'origin', 'HEAD:' . $cfg['github_branch']],
        $repoRoot,
        $env
    );
    $detail = trim($pushOut . "\n" . $pushErr);
    return [
        'mode' => 'git',
        'committed' => $committed,
        'unchanged' => $unchanged,
        'pushed' => $pushCode === 0,
        'sha' => $sha,
        'detail' => $detail !== '' ? $detail : ($pushCode === 0 ? 'Push concluído.' : 'Push falhou.'),
    ];
}

function vibe_publish_api(array $cfg, string $relSite, array $files, string $message): array
{
    $token = $cfg['github_token'];
    if ($token === '') {
        return ['mode' => 'api', 'committed' => false, 'pushed' => false, 'detail' => 'Token GitHub não configurado no servidor (VIBE_GITHUB_TOKEN).'];
    }
    $repo = $cfg['github_repo'];
    $branch = $cfg['github_branch'];
    $api = "https://api.github.com/repos/$repo";

    $ref = vibe_http_json('GET', "$api/git/ref/heads/$branch", [], $token);
    $headSha = $ref['object']['sha'] ?? '';
    if ($headSha === '') {
        throw new RuntimeException('Referência do branch não encontrada.');
    }
    $base = vibe_http_json('GET', "$api/git/commits/$headSha", [], $token);
    $baseTree = $base['tree']['sha'] ?? '';

    $tree = [];
    foreach ($files as $path => $content) {
        $blob = vibe_http_json('POST', "$api/git/blobs", [
            'content' => base64_encode($content),
            'encoding' => 'base64',
        ], $token);
        if (empty($blob['sha'])) {
            throw new RuntimeException("Falha ao criar blob de $path");
        }
        $tree[] = ['path' => $relSite . '/' . $path, 'mode' => '100644', 'type' => 'blob', 'sha' => $blob['sha']];
    }

    $newTree = vibe_http_json('POST', "$api/git/trees", ['base_tree' => $baseTree, 'tree' => $tree], $token);
    $commit = vibe_http_json('POST', "$api/git/commits", [
        'message' => $message,
        'tree' => $newTree['sha'],
        'parents' => [$headSha],
    ], $token);
    vibe_http_json('PATCH', "$api/git/refs/heads/$branch", ['sha' => $commit['sha'], 'force' => false], $token);

    return [
        'mode' => 'api',
        'committed' => true,
        'pushed' => true,
        'sha' => $commit['sha'] ?? '',
        'detail' => 'Commit enviado via GitHub API.',
    ];
}

function vibe_publish(string $root, string $slug, string $name, array $files, array $cfg): array
{
    $files = vibe_inject_design_system($files, $cfg['sites_dir']);
    vibe_write_site($cfg['sites_dir'], $slug, $files);

    $liveUrl = $cfg['base_url'] . '/' . $slug . '/';
    $message = sprintf('vibe: publish %s (%s) - %d arquivos', $slug, $name, count($files));

    $gitRoot = vibe_git_root($root);
    $sitesReal = realpath($cfg['sites_dir']) ?: $cfg['sites_dir'];
    $insideRepo = $gitRoot !== null && strpos($sitesReal . '/', rtrim($gitRoot, '/') . '/') === 0;

    try {
        if ($insideRepo) {
            $relSites = ltrim(substr($sitesReal, strlen($gitRoot)), '/');
            $git = vibe_publish_git($gitRoot, $relSites, $message, $cfg);
        } else {
            $relSite = trim($cfg['repo_sites_path'], '/') . '/' . $slug;
            $git = vibe_publish_api($cfg, $relSite, $files, $message);
        }
    } catch (Throwable $e) {
        $git = ['mode' => 'error', 'committed' => false, 'pushed' => false, 'detail' => $e->getMessage()];
    }

    return ['live_url' => $liveUrl, 'git' => $git, 'files' => count($files)];
}

$action = (string) ($_GET['action'] ?? '');
$rawBody = file_get_contents('php://input') ?: '';
$body = json_decode($rawBody ?: '{}', true);
if (!is_array($body)) {
    $body = [];
}

if ($action === 'status') {
    $gitRoot = vibe_git_root($root);
    vibe_json_out([
        'ok' => true,
        'repo' => $cfg['github_repo'],
        'branch' => $cfg['github_branch'],
        'token_configured' => $cfg['github_token'] !== '',
        'local_git' => $gitRoot !== null,
        'mode' => $gitRoot !== null ? 'git' : ($cfg['github_token'] !== '' ? 'api' : 'none'),
        'sites_url' => $cfg['base_url'],
    ]);
}

if ($action === 'components') {
    $cssFile = vibe_design_system_path($cfg['sites_dir']);
    if ($cssFile === null) {
        vibe_json_out(['ok' => false, 'error' => 'Design system não encontrado no servidor.'], 404);
    }
    vibe_json_out([
        'ok' => true,
        'name' => 'Africa UI',
        'inspired_by' => '21st.dev / shadcn',
        'css' => (string) file_get_contents($cssFile),
    ]);
}

if ($action === 'registry') {
    $ref = trim((string) ($_GET['ref'] ?? ''));
    if (!preg_match('#^[a-z0-9][a-z0-9-]{0,40}/[a-z0-9][a-z0-9-]{0,60}$#i', $ref)) {
        vibe_json_out(['ok' => false, 'error' => 'Referência inválida. Use autor/componente.'], 400);
    }
    $cacheDir = $dataDir . '/21st-cache';
    if (!is_dir($cacheDir)) {
        @mkdir($cacheDir, 0755, true);
    }
    $cacheFile = $cacheDir . '/' . md5($ref) . '.json';
    if (is_file($cacheFile) && (time() - (int) filemtime($cacheFile)) < 86400) {
        vibe_json_out(['ok' => true, 'cached' => true, 'component' => json_decode((string) file_get_contents($cacheFile), true)]);
    }
    $apiKey = (string) vibe_cfg('21st_api_key', '');
    $headers = ['Accept: application/json', 'User-Agent: AfricaClaw-Vibe/1.0'];
    if ($apiKey !== '') {
        $headers[] = 'x-api-key: ' . $apiKey;
    }
    $ch = curl_init('https://21st.dev/r/' . $ref);
    curl_setopt_array($ch, [
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 20,
    ]);
    $res = curl_exec($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    $decoded = is_string($res) ? json_decode($res, true) : null;
    if ($code >= 200 && $code < 300 && is_array($decoded)) {
        @file_put_contents($cacheFile, json_encode($decoded));
        vibe_json_out(['ok' => true, 'cached' => false, 'component' => $decoded]);
    }
    $reason = is_array($decoded) && isset($decoded['reason']) ? $decoded['reason'] : 'HTTP ' . $code;
    vibe_json_out([
        'ok' => false,
        'error' => 'Registry 21st.dev indisponível (' . $reason . '). Configure VIBE_21ST_API_KEY para importar componentes pagos.',
        'fallback' => 'Africa UI',
    ], 502);
}

if ($action === 'list') {
    $u = vibe_user($pdo);
    $stmt = $pdo->prepare("SELECT slug, name, live_url, last_commit, last_push, published_at, updated_at
                           FROM vibe_projects WHERE user_id = ? ORDER BY updated_at DESC LIMIT 60");
    $stmt->execute([(int) $u['id']]);
    vibe_json_out(['ok' => true, 'projects' => $stmt->fetchAll(PDO::FETCH_ASSOC)]);
}

if ($action === 'get') {
    $u = vibe_user($pdo);
    $slug = vibe_slug((string) ($_GET['slug'] ?? ''));
    $stmt = $pdo->prepare("SELECT slug, name, files, live_url, last_commit, last_push, published_at, updated_at
                           FROM vibe_projects WHERE user_id = ? AND slug = ?");
    $stmt->execute([(int) $u['id'], $slug]);
    $row = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$row) {
        vibe_json_out(['ok' => false, 'error' => 'Projeto não encontrado.'], 404);
    }
    $row['files'] = json_decode($row['files'], true) ?: [];
    vibe_json_out(['ok' => true, 'project' => $row]);
}

if ($action === 'save') {
    $u = vibe_user($pdo);
    $slug = vibe_slug((string) ($body['slug'] ?? ''));
    $name = trim((string) ($body['name'] ?? 'Projeto sem nome'));
    $name = vibe_limit($name !== '' ? $name : 'Projeto sem nome', 120);
    $files = vibe_validate_files($body['files'] ?? []);

    $stmt = $pdo->prepare("SELECT user_id FROM vibe_projects WHERE slug = ?");
    $stmt->execute([$slug]);
    $owner = $stmt->fetchColumn();
    if ($owner !== false && (int) $owner !== (int) $u['id']) {
        vibe_json_out(['ok' => false, 'error' => 'Este slug já pertence a outro projeto.'], 409);
    }

    $stmt = $pdo->prepare("
        INSERT INTO vibe_projects (user_id, slug, name, files, updated_at)
        VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(slug) DO UPDATE SET
            name = excluded.name,
            files = excluded.files,
            updated_at = CURRENT_TIMESTAMP
    ");
    $stmt->execute([(int) $u['id'], $slug, $name, json_encode($files, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)]);
    vibe_json_out(['ok' => true, 'slug' => $slug, 'files' => count($files)]);
}

if ($action === 'publish') {
    $u = vibe_user($pdo);
    $slug = vibe_slug((string) ($body['slug'] ?? ''));
    $name = trim((string) ($body['name'] ?? 'Projeto sem nome'));
    $name = vibe_limit($name !== '' ? $name : 'Projeto sem nome', 120);
    $files = vibe_validate_files($body['files'] ?? []);

    $stmt = $pdo->prepare("SELECT user_id FROM vibe_projects WHERE slug = ?");
    $stmt->execute([$slug]);
    $owner = $stmt->fetchColumn();
    if ($owner !== false && (int) $owner !== (int) $u['id']) {
        vibe_json_out(['ok' => false, 'error' => 'Este slug já pertence a outro projeto.'], 409);
    }

    try {
        $result = vibe_publish($root, $slug, $name, $files, $cfg);
    } catch (Throwable $e) {
        vibe_json_out(['ok' => false, 'error' => 'Falha ao publicar: ' . $e->getMessage()], 500);
    }

    $stmt = $pdo->prepare("
        INSERT INTO vibe_projects (user_id, slug, name, files, live_url, last_commit, last_push, published_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        ON CONFLICT(slug) DO UPDATE SET
            name = excluded.name,
            files = excluded.files,
            live_url = excluded.live_url,
            last_commit = excluded.last_commit,
            last_push = excluded.last_push,
            published_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP
    ");
    $stmt->execute([
        (int) $u['id'],
        $slug,
        $name,
        json_encode($files, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        $result['live_url'],
        $result['git']['sha'] ?? '',
        !empty($result['git']['pushed']) ? 1 : 0,
    ]);

    vibe_json_out([
        'ok' => true,
        'slug' => $slug,
        'url' => $result['live_url'],
        'files' => $result['files'],
        'git' => $result['git'],
    ]);
}

if ($action === 'delete') {
    $u = vibe_user($pdo);
    $slug = vibe_slug((string) ($body['slug'] ?? ''));
    $stmt = $pdo->prepare("DELETE FROM vibe_projects WHERE user_id = ? AND slug = ?");
    $stmt->execute([(int) $u['id'], $slug]);
    vibe_rmdir($cfg['sites_dir'] . '/' . $slug);
    vibe_json_out(['ok' => true]);
}

vibe_json_out(['ok' => false, 'error' => 'Ação inválida'], 400);
