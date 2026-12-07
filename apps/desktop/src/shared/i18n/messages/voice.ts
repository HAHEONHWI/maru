import { defineMessages } from '../core'

export const voice = defineMessages(
  {
    'voice.readAloud': 'Read aloud',
    'voice.stopReading': 'Stop reading',
    'voice.read.notInstalled':
      'Read aloud needs {program} on Maru Server. The setup guide has the steps.',
    'voice.read.noModel':
      'Read aloud needs a {engine} model on Maru Server. The setup guide has the steps.',
    'voice.read.noEngine':
      'No text-to-speech engine is ready on Maru Server. The setup guide has the steps.',
    'voice.read.unspeakable': 'This reply has nothing to read aloud.',
    'voice.read.failed': 'Read aloud failed. {error}',
    'voice.section': 'Voice',
    'voice.intro':
      'Talk to bots and hear their replies. Speech engines run on Maru Server or on a GPU server you run.',
    'voice.gpu.title': 'GPU server',
    'voice.gpu.label': 'GPU server address',
    'voice.gpu.about':
      'Voice input goes to this server first. When it is off, the engines on Maru Server take over. No audio goes to it before you save the address.',
    'voice.gpu.invalid': 'Enter an address that starts with http:// or https://.',
    'voice.gpu.failed': 'Couldn’t change the GPU server: {error}',
    'voice.engines.title': 'Engines',
    'voice.engines.list': 'Voice engines',
    'voice.engines.order': 'Maru uses the first ready engine of each kind, in this order.',
    'voice.engines.checkAgain': 'Check again',
    'voice.engines.loadFailed': 'Couldn’t read the voice engines: {error}',
    'voice.kind.stt': 'Voice input',
    'voice.kind.tts': 'Read aloud',
    'voice.backend.local': 'Maru Server',
    'voice.backend.gpuServer': 'GPU server',
    'voice.backend.api': 'API',
    'voice.state.ready': 'Ready',
    'voice.state.notInstalled': 'Not installed',
    'voice.state.noModel': 'No model',
    'voice.state.notChosen': 'Not chosen',
    'voice.state.unreachable': 'Unreachable',
    'voice.state.notReady': 'Not ready',
  },
  {
    'voice.readAloud': '소리 내어 읽기',
    'voice.stopReading': '읽기 중지',
    'voice.read.notInstalled':
      '소리 내어 읽기에는 Maru Server에 {program}이(가) 필요해요. 설정 가이드에 방법이 있어요.',
    'voice.read.noModel':
      '소리 내어 읽기에는 Maru Server에 {engine} 모델이 필요해요. 설정 가이드에 방법이 있어요.',
    'voice.read.noEngine':
      'Maru Server에 준비된 음성 합성 엔진이 없어요. 설정 가이드에 방법이 있어요.',
    'voice.read.unspeakable': '이 답장에는 소리 내어 읽을 내용이 없어요.',
    'voice.read.failed': '소리 내어 읽기에 실패했어요. {error}',
    'voice.section': '음성',
    'voice.intro':
      '봇에게 말로 이야기하고 답장을 들을 수 있어요. 음성 엔진은 Maru Server나 직접 운영하는 GPU 서버에서 실행돼요.',
    'voice.gpu.title': 'GPU 서버',
    'voice.gpu.label': 'GPU 서버 주소',
    'voice.gpu.about':
      '음성 입력은 이 서버로 먼저 가요. 서버가 꺼져 있으면 Maru Server의 엔진이 대신 맡아요. 주소를 저장하기 전에는 이 서버로 오디오를 보내지 않아요.',
    'voice.gpu.invalid': 'http:// 또는 https://로 시작하는 주소를 입력하세요.',
    'voice.gpu.failed': 'GPU 서버를 바꾸지 못했어요: {error}',
    'voice.engines.title': '엔진',
    'voice.engines.list': '음성 엔진',
    'voice.engines.order': '종류마다 이 순서에서 처음 준비된 엔진을 사용해요.',
    'voice.engines.checkAgain': '다시 확인',
    'voice.engines.loadFailed': '음성 엔진을 읽지 못했어요: {error}',
    'voice.kind.stt': '음성 입력',
    'voice.kind.tts': '소리 내어 읽기',
    'voice.backend.local': 'Maru Server',
    'voice.backend.gpuServer': 'GPU 서버',
    'voice.backend.api': 'API',
    'voice.state.ready': '준비됨',
    'voice.state.notInstalled': '설치되지 않음',
    'voice.state.noModel': '모델 없음',
    'voice.state.notChosen': '선택하지 않음',
    'voice.state.unreachable': '연결할 수 없음',
    'voice.state.notReady': '준비되지 않음',
  },
)
