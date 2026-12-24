<?php
// Copy to api-config.php on the web server and fill in the mailbox password.
// api-config.php is not kept in the repository.
return [
    'smtp_host' => 'mail.botream.com',
    'smtp_port' => 465,              // 465 = TLS from the start, 587 = STARTTLS
    'smtp_user' => 'rpa@botream.com',
    'smtp_password' => '',
    'from' => 'rpa@botream.com',
    'to' => 'info@botream.com',
    'stats_key' => '',               // long random text; the download counts are at api.php?stats=<this>
];
