import { defineMessages } from '../core'

export const notifications = defineMessages(
  {
    'notifications.mutedHint': 'No notifications. Its unread badge still counts.',
    'notifications.unmutedHint': 'Notifies about its replies and Workers.',
    'notifications.muteName': 'Mute {name}',
    'notifications.title': 'Notifications',
    'notifications.show': 'Show notifications',
    'notifications.showHint':
      'When a bot finishes a reply, a Worker finishes or fails, or a bot needs your input. The chat you are looking at stays quiet.',
    'notifications.sound': 'Play a sound',
    'notifications.soundHint':
      'The system notification sound. Focus and Do Not Disturb still apply.',
    'notifications.preview': 'Show message preview',
    'notifications.previewHint': 'The first line of the reply. Off shows only “New message”.',
    'notifications.muteBots': 'Mute bots',
    'notifications.noBots': 'No bots yet. Connect to Maru Server first.',
    'notifications.error.missing': 'Notification settings are missing.',
    'notifications.error.switch': 'Notification setting "{key}" must be on or off.',
    'notifications.error.mutedBots': 'Muted bots must be a list of bot ids.',
    'notifications.error.mutedTeams': 'Muted teams must be a list of session keys.',
  },
  {
    'notifications.mutedHint': '알림을 보내지 않아요. 읽지 않은 배지는 계속 표시돼요.',
    'notifications.unmutedHint': '답장과 Worker 소식을 알려 줘요.',
    'notifications.muteName': '{name} 알림 끄기',
    'notifications.title': '알림',
    'notifications.show': '알림 표시',
    'notifications.showHint':
      '봇이 답장을 마치거나, Worker가 끝나거나 실패하거나, 봇에게 내 입력이 필요할 때 알려 줘요. 보고 있는 채팅은 알리지 않아요.',
    'notifications.sound': '소리 재생',
    'notifications.soundHint':
      '시스템 알림 소리를 써요. 집중 모드와 방해 금지 모드 설정은 그대로 적용돼요.',
    'notifications.preview': '메시지 미리보기 표시',
    'notifications.previewHint': '답장의 첫 줄을 보여 줘요. 끄면 “새 메시지”만 표시해요.',
    'notifications.muteBots': '봇 알림 끄기',
    'notifications.noBots': '아직 봇이 없어요. 먼저 Maru Server에 연결하세요.',
    'notifications.error.missing': '알림 설정이 없어요.',
    'notifications.error.switch': '알림 설정 "{key}"은(는) 켬 또는 끔이어야 해요.',
    'notifications.error.mutedBots': '알림 끈 봇은 봇 ID 목록이어야 해요.',
    'notifications.error.mutedTeams': '알림 끈 팀은 세션 키 목록이어야 해요.',
  },
)
