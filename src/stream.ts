import { llm } from './llm.js';

const stream = await llm.stream('Gợi ý lịch trình 3 ngày ở Đà Lạt, mỗi ngày 3 gạch đầu dòng.');
for await (const chunk of stream) {
  process.stdout.write(chunk.text);
}
process.stdout.write('\n');
