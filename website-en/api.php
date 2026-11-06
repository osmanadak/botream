<?php
/**
 * Demo request form: sends the visitor's request to the sales mailbox over SMTP.
 * Settings (SMTP host, account, password, recipient) live in api-config.php next to this file,
 * which is not kept in the repository; copy api-config.example.php to create it.
 *
 * Download counter: the download buttons link straight to the installers and, on a click, post to
 * api.php?download=server|agent, which adds one to download-counts.txt;
 * api.php?stats=<stats_key> shows the counts.
 */

declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');

function reply(int $status, array $body): void
{
    http_response_code($status);
    echo json_encode($body, JSON_UNESCAPED_UNICODE);
    exit;
}

/** One "file name=count" line per installer; .htaccess keeps it from being read directly. */
const COUNTS_FILE = __DIR__ . '/download-counts.txt';

if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_GET['download'])) record_download((string)$_GET['download']);
if ($_SERVER['REQUEST_METHOD'] === 'GET' && isset($_GET['stats'])) show_download_counts((string)$_GET['stats']);

if ($_SERVER['REQUEST_METHOD'] !== 'POST') reply(405, ['ok' => false, 'error' => 'method']);

$configFile = __DIR__ . '/api-config.php';
if (!is_file($configFile)) reply(500, ['ok' => false, 'error' => 'config']);
$config = require $configFile;

$input = json_decode(file_get_contents('php://input') ?: '', true);
if (!is_array($input)) $input = $_POST;

// Bots fill the hidden field; they get a success answer and nothing is sent.
if (trim((string)($input['website'] ?? '')) !== '') reply(200, ['ok' => true]);

/** One header-safe line of at most $max characters. */
function field(array $input, string $name, int $max): string
{
    $value = trim(preg_replace('/[\r\n\t]+/', ' ', (string)($input[$name] ?? '')));
    return mb_substr($value, 0, $max);
}

$name = field($input, 'name', 120);
$company = field($input, 'company', 160);
$email = field($input, 'email', 200);
$message = mb_substr(trim(str_replace("\r\n", "\n", (string)($input['message'] ?? ''))), 0, 5000);

if ($name === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) reply(422, ['ok' => false, 'error' => 'invalid']);

// A few requests per address per hour are enough for a demo form.
$limitFile = sys_get_temp_dir() . '/botream-demo-' . md5($_SERVER['REMOTE_ADDR'] ?? '') . '.json';
$recent = is_file($limitFile) ? array_filter((array)json_decode((string)file_get_contents($limitFile), true), fn($t) => $t > time() - 3600) : [];
if (count($recent) >= 5) reply(429, ['ok' => false, 'error' => 'rate']);
$recent[] = time();
@file_put_contents($limitFile, json_encode(array_values($recent)));

$subject = 'Botream demo — ' . ($company !== '' ? $company : $name);
$body = "Name: {$name}\nCompany: {$company}\nEmail: {$email}\nIP: " . ($_SERVER['REMOTE_ADDR'] ?? '') . "\nDate: " . date('c') . "\n\n{$message}\n";

try {
    send_mail($config, $subject, $body, $email, $name);
    reply(200, ['ok' => true]);
} catch (Throwable $error) {
    error_log('Botream demo form: ' . $error->getMessage());
    reply(502, ['ok' => false, 'error' => 'send']);
}

/** Counts a click on a download button, under the name of the newest installer of that kind. */
function record_download(string $kind): void
{
    if (!in_array($kind, ['server', 'agent'], true)) reply(404, ['ok' => false, 'error' => 'download']);
    $latest = json_decode((string)@file_get_contents(__DIR__ . '/downloads/latest.json'), true);
    $fileName = basename((string)($latest[$kind]['fileName'] ?? ''));
    if ($fileName === '') reply(404, ['ok' => false, 'error' => 'download']);

    count_download($fileName);
    http_response_code(204);
    exit;
}

function count_download(string $fileName): void
{
    $file = @fopen(COUNTS_FILE, 'c+');
    if (!$file) {
        error_log('Botream downloads: cannot open ' . COUNTS_FILE);
        return;
    }
    if (flock($file, LOCK_EX)) {
        $counts = parse_counts((string)stream_get_contents($file));
        $counts[$fileName] = ($counts[$fileName] ?? 0) + 1;
        $lines = '';
        foreach ($counts as $name => $count) $lines .= "{$name}={$count}\n";
        rewind($file);
        ftruncate($file, 0);
        fwrite($file, $lines);
        flock($file, LOCK_UN);
    }
    fclose($file);
}

function parse_counts(string $text): array
{
    $counts = [];
    foreach (preg_split('/\R/', $text, -1, PREG_SPLIT_NO_EMPTY) as $line) {
        [$name, $count] = array_pad(explode('=', $line, 2), 2, '0');
        $counts[$name] = (int)$count;
    }
    return $counts;
}

/** The counts as plain text, for whoever has stats_key from api-config.php; anyone else sees nothing. */
function show_download_counts(string $key): void
{
    $configFile = __DIR__ . '/api-config.php';
    $expected = is_file($configFile) ? (string)((require $configFile)['stats_key'] ?? '') : '';
    if ($expected === '' || !hash_equals($expected, $key)) reply(404, ['ok' => false, 'error' => 'not-found']);

    $counts = parse_counts((string)@file_get_contents(COUNTS_FILE));
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: no-store');
    foreach ($counts as $name => $count) echo "{$name}: {$count}\n";
    echo 'Total: ' . array_sum($counts) . "\n";
    exit;
}

/** Sends a plain-text UTF-8 message with SMTP AUTH LOGIN (implicit TLS on 465, STARTTLS otherwise). */
function send_mail(array $config, string $subject, string $body, string $replyTo, string $replyName): void
{
    $host = $config['smtp_host'];
    $port = (int)$config['smtp_port'];
    $implicitTls = $port === 465;
    $socket = stream_socket_client(($implicitTls ? 'ssl://' : 'tcp://') . "{$host}:{$port}", $errno, $errstr, 20);
    if (!$socket) throw new RuntimeException("connect {$host}:{$port}: {$errstr}");
    stream_set_timeout($socket, 20);

    $read = function () use ($socket): string {
        $response = '';
        while (($line = fgets($socket, 515)) !== false) {
            $response .= $line;
            if (strlen($line) < 4 || $line[3] === ' ') break;
        }
        return $response;
    };
    $command = function (?string $line, int ...$expected) use ($socket, $read): string {
        if ($line !== null) fwrite($socket, $line . "\r\n");
        $response = $read();
        if (!in_array((int)substr($response, 0, 3), $expected, true)) {
            $shown = str_starts_with((string)$line, 'AUTH') || $line === null ? '' : " ({$line})";
            throw new RuntimeException('SMTP' . $shown . ': ' . trim($response));
        }
        return $response;
    };

    $hostname = $_SERVER['SERVER_NAME'] ?? 'botream.com';
    $command(null, 220);
    $command("EHLO {$hostname}", 250);
    if (!$implicitTls) {
        $command('STARTTLS', 220);
        if (!stream_socket_enable_crypto($socket, true, STREAM_CRYPTO_METHOD_TLS_CLIENT)) throw new RuntimeException('STARTTLS failed');
        $command("EHLO {$hostname}", 250);
    }
    $command('AUTH LOGIN', 334);
    $command(base64_encode($config['smtp_user']), 334);
    $command(base64_encode($config['smtp_password']), 235);
    $command("MAIL FROM:<{$config['from']}>", 250);
    $command("RCPT TO:<{$config['to']}>", 250, 251);
    $command('DATA', 354);

    $encode = fn(string $text) => '=?UTF-8?B?' . base64_encode($text) . '?=';
    $headers = [
        'Date: ' . date('r'),
        'From: ' . $encode('Botream Website') . " <{$config['from']}>",
        "To: <{$config['to']}>",
        'Reply-To: ' . $encode($replyName) . " <{$replyTo}>",
        'Subject: ' . $encode($subject),
        'Message-ID: <' . bin2hex(random_bytes(12)) . '@' . substr(strrchr($config['from'], '@'), 1) . '>',
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
    ];
    $data = implode("\r\n", $headers) . "\r\n\r\n" . rtrim(chunk_split(base64_encode($body), 76, "\r\n")) . "\r\n.";
    $command($data, 250);
    $command('QUIT', 221);
    fclose($socket);
}
