import type { Messages } from './en.ts';

// Tiếng Việt. The rules are in en.ts; the type makes sure no text is missing here.
export const vi: Messages = {
  app: {
    name: 'Travel Assistant',
    newChat: 'Trò chuyện mới',
    loading: 'Đang tải…',
    httpError: ({ status }) => `Đã xảy ra lỗi (${status}). Vui lòng thử lại.`,
  },
  language: {
    label: 'Ngôn ngữ',
  },
  theme: {
    toDark: 'Chuyển sang giao diện tối',
    toLight: 'Chuyển sang giao diện sáng',
  },
  landing: {
    // Non-breaking spaces keep each compound word on one line
    headline: ({ guides }) =>
      `Giải\u00a0đáp thiết\u00a0thực từ\u00a0${guides}\u00a0cẩm\u00a0nang du\u00a0lịch`,
    lede: 'Hỏi về giờ mở cửa, giá vé và cách di chuyển, bằng tiếng Anh hoặc tiếng Việt.',
    signIn: 'Đăng nhập bằng Google',
    free: 'Miễn phí, tối đa 20 câu hỏi mỗi ngày.',
  },
  carousel: {
    label: 'Các thành phố có trong cẩm nang',
    photos: 'Ảnh',
    role: 'trình chiếu ảnh',
    slideRole: 'ảnh',
    slide: ({ position, total }) => `${position} trên ${total}`,
    caption: ({ landmark, city }) => `${landmark} - ${city}`,
    current: (v) => `${v.landmark} - ${v.city}, ${v.position} trên ${v.total}`,
    previous: 'Thành phố trước',
    next: 'Thành phố tiếp theo',
    pause: 'Tạm dừng',
    play: 'Tiếp tục',
  },
  chat: {
    greeting: 'Bạn muốn đi đâu?',
    conversation: 'Cuộc trò chuyện',
    showMenu: 'Mở danh sách trò chuyện',
    closeMenu: 'Đóng danh sách trò chuyện',
    stopped: '(đã dừng)',
    feedback: 'Câu trả lời này có hữu ích không?',
    useful: 'Hữu ích',
    notUseful: 'Không hữu ích',
  },
  composer: {
    placeholder: 'Hỏi về giờ mở cửa, giá vé, cách di chuyển…',
    label: 'Câu hỏi của bạn',
    ask: 'Gửi câu hỏi',
    stop: 'Dừng',
  },
  sidebar: {
    label: 'Các cuộc trò chuyện',
    empty: 'Các cuộc trò chuyện của bạn sẽ hiện ở đây.',
    signOut: 'Đăng xuất',
    groups: {
      today: 'Hôm nay',
      yesterday: 'Hôm qua',
      week: '7 ngày qua',
      earlier: 'Trước đó',
    },
  },
  trips: {
    heading: 'Gợi ý chuyến đi',
    viewAll: 'Xem tất cả',
    showLess: 'Thu gọn',
    title: ({ days, city }) => `${days} ngày ở ${city}`,
    question: ({ days, city }) => `Lên kế hoạch chuyến đi ${days} ngày ở ${city}`,
    landmarkIn: ({ landmark, country }) => `${landmark}, ${country}`,
    note: 'Nếu bạn hỏi về nơi khác, trợ lý sẽ cho biết cẩm nang chưa có nơi đó. Ảnh đã được cắt bớt.',
    photo: 'Ảnh',
  },
  status: {
    sending: 'Đang gửi…',
    reading_question: 'Đang đọc câu hỏi…',
    searching_guides: 'Đang tìm trong cẩm nang…',
    picking_passages: 'Đang chọn những đoạn phù hợp…',
    writing_answer: 'Đang viết câu trả lời…',
    no_matching_guides: 'Chưa có cẩm nang phù hợp…',
    checking_weather: 'Đang xem thời tiết…',
  },
  errors: {
    signedOut: 'Vui lòng đăng nhập lại.',
    sessionExpired: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.',
    signInFailed: 'Đăng nhập không thành công. Vui lòng thử lại.',
    tooManyRequests: 'Quá nhiều yêu cầu, vui lòng chờ một lát rồi thử lại.',
    noAnswer: 'Máy chủ không gửi câu trả lời.',
    connectionLost: 'Mất kết nối. Vui lòng thử lại.',
    historyFailed: 'Không tải được cuộc trò chuyện này. Hãy chọn lại trong danh sách để thử lại.',
    threadsFailed: 'Không tải được các cuộc trò chuyện của bạn.',
    unknown: 'Đã xảy ra lỗi. Vui lòng thử lại.',
  },
  serverErrors: {
    user_limit: 'Bạn đã dùng hết số câu hỏi của hôm nay. Giới hạn được đặt lại lúc 00:00 UTC.',
    global_limit: 'Hôm nay trợ lý đã quá tải. Vui lòng thử lại vào ngày mai.',
    timeout: 'Mất quá nhiều thời gian, vui lòng thử lại.',
    failed: 'Đã xảy ra lỗi, vui lòng thử lại.',
  },
};
