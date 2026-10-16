/** Turkish texts shared by the whole app: the layout, menus, general buttons and formats. */
const tr: Record<string, string> = {
  // Navigation
  Workspace: 'Çalışma alanı',
  Dashboard: 'Pano',
  Inbox: 'Gelen kutusu',
  Tasks: 'Görevler',
  Executions: 'Çalıştırmalar',
  'Selector health': 'Seçici sağlığı',
  Schedules: 'Zamanlamalar',
  Triggers: 'Tetikleyiciler',
  Queues: 'Kuyruklar',
  'Global values': 'Genel değerler',
  Vaults: 'Kasalar',
  Administration: 'Yönetim',
  Users: 'Kullanıcılar',
  Roles: 'Roller',
  Agents: 'Ajanlar',
  Settings: 'Ayarlar',
  Performance: 'Performans',
  'Audit log': 'Denetim kaydı',
  'System health': 'Sistem sağlığı',
  'Server version': 'Sunucu sürümü',
  Licenses: 'Lisanslar',
  // License banners (top of the app for the Admin role; where runs are started for everyone)
  'last day': 'son gün',
  '1 day left': '1 gün kaldı',
  '{count} days left': '{count} gün kaldı',
  'Botream runs as a trial until {date} ({left}). Upload a license to keep running tasks after that.':
    'Botream {date} tarihine kadar deneme sürümü olarak çalışıyor ({left}). Bundan sonra da görev çalıştırmak için bir lisans yükleyin.',
  'The Botream trial expired on {date}: tasks cannot run. Upload a license to run them again.':
    'Botream deneme süresi {date} tarihinde sona erdi: görevler çalıştırılamıyor. Yeniden çalıştırmak için bir lisans yükleyin.',
  'The Botream license expires on {date} ({left}). Upload the new license before then so tasks keep running.':
    'Botream lisansı {date} tarihinde sona eriyor ({left}). Görevlerin çalışmaya devam etmesi için yeni lisansı bu tarihten önce yükleyin.',
  'The Botream license expired on {date}: tasks cannot run. Upload a new license to run them again.':
    'Botream lisansı {date} tarihinde sona erdi: görevler çalıştırılamıyor. Yeniden çalıştırmak için yeni bir lisans yükleyin.',
  'The Botream trial expired on {date}': 'Botream deneme süresi {date} tarihinde sona erdi',
  'The Botream license expired on {date}': 'Botream lisansı {date} tarihinde sona erdi',
  'Tasks cannot run until an administrator uploads a new license under Administration → Licenses. Schedules and triggers record the refused runs.':
    'Bir yönetici Yönetim → Lisanslar altında yeni bir lisans yükleyene kadar görevler çalıştırılamaz. Zamanlamalar ve tetikleyiciler reddedilen çalıştırmaları kaydeder.',
  // User menu
  'Sign out': 'Oturumu kapat',
  Language: 'Dil',
  'Expand sidebar': 'Kenar çubuğunu genişlet',
  'Collapse sidebar': 'Kenar çubuğunu daralt',
  // Error boundary areas ("Something went wrong in the {area}")
  page: 'sayfa',
  // Formats
  'just now': 'az önce',
  'Local copy of v{version}': 'v{version} sürümünün yerel kopyası',
  'Local copy': 'Yerel kopya',
  // Errors
  'Something went wrong': 'Bir şeyler ters gitti',
  'Cannot reach the server': 'Sunucuya ulaşılamıyor',
};

export default tr;
