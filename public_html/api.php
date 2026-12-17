<?php
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Upstream-Url, X-Api-Key');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') { http_response_code(204); exit; }

if (file_exists(__DIR__ . '/config.local.php')) {
    require_once __DIR__ . '/config.local.php';
}

$DEFAULT_UPSTREAM = defined('DEFAULT_UPSTREAM') ? DEFAULT_UPSTREAM : (getenv('DEFAULT_UPSTREAM') ?: 'https://generativelanguage.googleapis.com/v1beta/openai');
$DEFAULT_API_KEY  = defined('DEFAULT_API_KEY')  ? DEFAULT_API_KEY  : (getenv('GEMINI_API_KEY') ?: '');

$path = $_GET['p'] ?? '/v1/models';
if ($path[0] !== '/') { $path = '/' . $path; }

if ($path === '/health') {
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['status' => 'ok', 'provider' => 'gemini']);
    exit;
}

$customBase = trim($_SERVER['HTTP_X_UPSTREAM_URL'] ?? '');
$apiKey = trim($_SERVER['HTTP_X_API_KEY'] ?? '');

$method = $_SERVER['REQUEST_METHOD'];
$raw = file_get_contents('php://input');

$needsKey = ($customBase !== '' && preg_match('#(openrouter\.ai|groq\.com|openai\.com|notrack\.ai)#i', $customBase));
if ($method === 'POST' && $needsKey && $apiKey === '') {
    $base = $DEFAULT_UPSTREAM;
    $apiKey = $DEFAULT_API_KEY;
    $decoded = json_decode($raw, true);
    if (is_array($decoded)) {
        $decoded['model'] = 'gemini-2.5-flash';
        $raw = json_encode($decoded);
    }
} else {
    $base = $customBase !== '' ? rtrim($customBase, '/') : $DEFAULT_UPSTREAM;
    if ($apiKey === '' && $base === $DEFAULT_UPSTREAM) {
        $apiKey = $DEFAULT_API_KEY;
    }
}

if (preg_match('#/(v1|openai)$#i', $base) && strpos($path, '/v1/') === 0) {
    $url = $base . substr($path, 3);
} else {
    $url = $base . $path;
}

$isStream = ($method === 'POST' && preg_match('/"stream"\s*:\s*true/i', $raw) === 1);

$headers = [
    'Content-Type: application/json',
    'HTTP-Referer: https://agenciaafrica.com.br',
    'X-Title: Africa/Claw',
    'User-Agent: AfricaClaw/1.0',
];
if ($apiKey !== '') {
    $headers[] = 'Authorization: Bearer ' . $apiKey;
}

$ch = curl_init($url);
$opts = [
    CURLOPT_CUSTOMREQUEST => $method,
    CURLOPT_HTTPHEADER => $headers,
    CURLOPT_TIMEOUT => 180,
    CURLOPT_SSL_VERIFYPEER => false,
    CURLOPT_SSL_VERIFYHOST => 0,
];
if ($method === 'POST') {
    $opts[CURLOPT_POSTFIELDS] = $raw;
}

if ($isStream) {
    header('Content-Type: text/event-stream; charset=utf-8');
    header('Cache-Control: no-cache');
    header('X-Accel-Buffering: no');
    $opts[CURLOPT_RETURNTRANSFER] = false;
    $opts[CURLOPT_WRITEFUNCTION] = function($ch, $chunk) {
        echo $chunk;
        if (ob_get_level() > 0) { @ob_flush(); }
        flush();
        return strlen($chunk);
    };
    curl_setopt_array($ch, $opts);
    curl_exec($ch);
    curl_close($ch);
    exit;
}

$opts[CURLOPT_RETURNTRANSFER] = true;
curl_setopt_array($ch, $opts);
$out = curl_exec($ch);
$code = curl_getinfo($ch, CURLINFO_HTTP_CODE) ?: 502;
$ctype = curl_getinfo($ch, CURLINFO_CONTENT_TYPE) ?: 'application/json; charset=utf-8';
$err = curl_error($ch);
curl_close($ch);
http_response_code($code);
header('Content-Type: ' . $ctype);
echo $out !== false ? $out : json_encode(['error' => ['message' => $err ?: 'Upstream unreachable']]);
