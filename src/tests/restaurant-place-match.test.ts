import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  candidateStreet,
  listingStreets,
  namesAgreeFully,
  namesAreClose,
  resolvePlace,
  streetsAgree,
  type PlaceListing,
} from '../restaurants/place-match.ts';
import { PROBE_CASES } from './support/restaurant-probe-listings.ts';

const HANOI = 'vietnam_hanoi';

const listing = (
  name: string,
  address: string,
  ratingCount: number | null = 500,
): PlaceListing => ({
  placeId: `${name}|${address}`,
  name,
  address,
  rating: 4.2,
  ratingCount,
  status: 'OPERATIONAL',
  mapsUrl: 'https://maps.google.com/?cid=1',
});

const resolve = (name: string, address: string, listings: readonly PlaceListing[]) =>
  resolvePlace({ city: HANOI, name, address }, listings);

const sameStreet = (candidateAddress: string, listingAddress: string) =>
  streetsAgree(candidateStreet(candidateAddress), listingStreets(listingAddress));

await test('the tone mark may sit on either vowel: "Hoà" is "Hòa"', () => {
  assert.equal(namesAgreeFully('Quán Hoà', 'Quán Hòa', HANOI), 'with_marks');
  assert.ok(sameStreet('16 Hòe Nhai', '16 P. Hoè Nhai, Ba Đình'));
});

await test('five whole-word spellings count as equal, and nothing else does', () => {
  assert.ok(sameStreet('41 Ngô Sĩ Liên', '56 Ngô Sỹ Liên, Văn Miếu'));
  assert.ok(sameStreet('3 Lí Quốc Sư', '3 P. Lý Quốc Sư'));
  assert.ok(sameStreet('3 Quí Đôn', '3 Quý Đôn'));
  assert.ok(!sameStreet('3 Hồ Tây', '3 Hồ Tai'));
  assert.ok(!sameStreet('3 Sinh Từ', '3 Synh Từ'), 'only the whole word is another spelling');
});

await test('streets are compared without marks', () => {
  assert.ok(sameStreet('13 Lò Đúc', 'Hà Nội, Hai Bà Trưng, P. Lò Đuc'));
  assert.ok(!sameStreet('13 Lò Đúc', '19 P. Hàng Vôi, Hoàn Kiếm'));
});

await test('a listing gives a street name for each part of a corner address', () => {
  assert.deepEqual(listingStreets('Hàng Than/34 P. Nguyễn Trung Trực, Ba Đình'), {
    streets: ['hang than', 'nguyen trung truc', 'ba dinh'],
    houseNumber: '34',
  });
  assert.ok(sameStreet('87 Hàng Điếu', 'Hàng Điếu/87 P. Cửa Đông, Hoàn Kiếm'));
  assert.ok(sameStreet('98 Tô Ngọc Vân', 'Villa 28, Ngõ 11 - Tô Ngọc Vân, Tây Hồ'));
});

await test('street words are dropped at the start of a part only', () => {
  assert.deepEqual(listingStreets('16, Dốc P. Hoè Nhai').streets, ['hoe nhai']);
  assert.deepEqual(listingStreets('14 P P. Hàng Gà').streets, ['hang ga']);
  assert.deepEqual(listingStreets('10 Đ. Võ Chí Công').streets, ['vo chi cong']);
  assert.deepEqual(listingStreets('số nhà, 11 Ng. Trung Yên'), {
    streets: ['trung yen'],
    houseNumber: '11',
  });
  assert.deepEqual(candidateStreet('12 Hàng Đường').streets, ['hang duong']);
  assert.deepEqual(candidateStreet('5 Láng Hạ ngõ 3').streets, ['lang ha ngo 3']);
});

await test('a street word is dropped only as written with its marks', () => {
  assert.deepEqual(candidateStreet('5 Pho Hue').streets, ['pho hue']);
  assert.deepEqual(candidateStreet('5 Duong Lang').streets, ['duong lang']);
});

await test('a street word before a single word may belong to the name', () => {
  assert.deepEqual(candidateStreet('6B Đường Thành').streets, ['duong thanh', 'thanh']);
  assert.ok(sameStreet('6B Đường Thành', '6B P. Đường Thành, Hoàn Kiếm'));
  assert.ok(sameStreet('8 Phố Huế', '8 Huế, Hai Bà Trưng'));
  assert.deepEqual(candidateStreet('8 Đường Trần Phú').streets, ['tran phu']);
});

await test('a lane counts as its street, and its number is not a house number', () => {
  assert.deepEqual(candidateStreet('107 ngõ 36 Láng Hạ, Đống Đa'), {
    streets: ['lang ha'],
    houseNumber: '107',
  });
  assert.deepEqual(candidateStreet('ngõ 36 Láng Hạ'), { streets: ['lang ha'], houseNumber: null });
  assert.deepEqual(candidateStreet('Ngõ Trung Yên, Hàng Bạc'), {
    streets: ['trung yen'],
    houseNumber: null,
  });
  assert.deepEqual(listingStreets('Ngõ 11').streets, []);
});

await test("the candidate's street comes from before the first comma only", () => {
  assert.deepEqual(candidateStreet('5B Phủ Doãn, Hoàn Kiếm').streets, ['phu doan']);
  assert.ok(!sameStreet('5B Phủ Doãn, Hoàn Kiếm', '1 Đinh Tiên Hoàng, Hoàn Kiếm'));
  assert.deepEqual(candidateStreet('').streets, []);
});

await test("a candidate's address shows a street only with a house number or a street word", () => {
  assert.deepEqual(candidateStreet('Hoàn Kiếm, Hà Nội').streets, []);
  assert.deepEqual(candidateStreet('Phủ Doãn, Hoàn Kiếm').streets, []);
  assert.deepEqual(candidateStreet('phố Phủ Doãn, Hoàn Kiếm').streets, ['phu doan']);
  assert.deepEqual(candidateStreet('P. Phủ Doãn').streets, ['phu doan']);
  assert.deepEqual(candidateStreet('Đường Thành').streets, ['duong thanh', 'thanh']);
  assert.deepEqual(listingStreets('Hoàn Kiếm, Hà Nội').streets, ['hoan kiem', 'ha noi']);
});

await test('names agree fully on the same words in the same order', () => {
  assert.equal(namesAgreeFully('Phở Gà Châm', 'Phở gà Châm', HANOI), 'with_marks');
  assert.equal(namesAgreeFully('Phở Thìn', 'Phở Thìn Bờ Hồ', HANOI), null);
  assert.equal(namesAgreeFully('Quán Ngon', 'Quán Ăn Ngon', HANOI), null);
  assert.equal(namesAgreeFully('Gà Phở', 'Phở Gà', HANOI), null);
  assert.equal(namesAgreeFully('', 'Phở Gà', HANOI), null);
});

await test('marks decide when both names carry them', () => {
  assert.equal(namesAgreeFully('Phở Gà Châm', 'Phở Gà Chấm', HANOI), null);
  assert.equal(namesAgreeFully('Xới Cơm', 'Xôi Cốm', HANOI), null);
});

await test('a name without any mark is compared without marks, and the match says so', () => {
  assert.equal(namesAgreeFully('Bún Chả Ta', 'Bun Cha Ta', HANOI), 'without_marks');
  assert.equal(namesAgreeFully('Luk Lak', 'Luk Lak', HANOI), 'with_marks');
  assert.equal(namesAgreeFully('Bún Chả Ta', 'Bun Cha Toi', HANOI), null);
});

await test('a name is compared without its tail, "nhà hàng" and the city', () => {
  assert.equal(
    namesAgreeFully('Mr Bảy Miền Tây', 'Mr Bảy Miền Tây - Bánh Xèo', HANOI),
    'with_marks',
  );
  assert.equal(namesAgreeFully('Xới Cơm', 'Xới Cơm | Tiệm ăn gia đình', HANOI), 'with_marks');
  assert.equal(namesAgreeFully('Tầm Vị', 'Nhà hàng Tầm Vị', HANOI), 'with_marks');
  assert.equal(namesAgreeFully('Bún Chả Ta', 'Bun Cha Ta Hanoi', HANOI), 'without_marks');
  assert.equal(namesAgreeFully('Bún Chả Ta', 'Bún Chả Ta Hà Nội', HANOI), 'with_marks');
  assert.equal(namesAgreeFully('Bún Chả Ta', 'Bun Cha Ta Ha Noi', HANOI), 'without_marks');
  assert.equal(namesAgreeFully('Phở 10 Lý Quốc Sư', 'Phở 10 Lý Quốc Sư', HANOI), 'with_marks');
});

await test('a name that is only the dropped words keeps them', () => {
  assert.equal(namesAgreeFully('Nhà hàng Hà Nội', 'Nhà hàng Hà Nội', HANOI), 'with_marks');
  assert.equal(namesAgreeFully('Nhà hàng Hà Nội', 'Phở Thìn', HANOI), null);
});

await test('a city the catalog does not know drops no city name', () => {
  assert.equal(namesAgreeFully('Bún Chả Ta', 'Bún Chả Ta Hà Nội', 'nowhere'), null);
});

await test('a name is close when it differs in marks only or holds the other name', () => {
  assert.ok(namesAreClose('Phở Gà Châm', 'phở gà chấm', HANOI));
  assert.ok(namesAreClose('Phở Gà Châm', 'Quán Phở Gà Châm', HANOI));
  assert.ok(namesAreClose('Quán Phở Gà Châm', 'Phở Gà Châm', HANOI));
  assert.ok(!namesAreClose('Bún Ngan Nhàn', 'Bún Ngan Bà Nhàn', HANOI));
  assert.ok(!namesAreClose('Phở Gà Châm', 'Phở Gà Châm', HANOI), 'full agreement is not "close"');
  assert.ok(!namesAreClose('Phở Gà Châm', '', HANOI));
});

await test('a single match with the same house number is taken', () => {
  const taken = resolve('Phở Gà Nguyệt', '5B Phủ Doãn, Hoàn Kiếm', [
    listing('Phở Gà Nguyệt', '5b P. Phủ Doãn, Hoàn Kiếm, Hà Nội 100000'),
  ]);
  assert.equal(taken.outcome, 'taken');
  assert.deepEqual(taken.outcome === 'taken' && taken.marks, []);
});

await test('a single match is taken when a house number is missing, and says so', () => {
  const taken = resolve('Phở Gà Nguyệt', 'phố Phủ Doãn, Hoàn Kiếm', [
    listing('Phở Gà Nguyệt', '5b P. Phủ Doãn, Hoàn Kiếm'),
  ]);
  assert.deepEqual(taken.outcome === 'taken' && taken.marks, ['number_not_checked']);

  const unnumbered = resolve('Phở Gà Nguyệt', '5B Phủ Doãn', [
    listing('Phở Gà Nguyệt', 'P. Phủ Doãn, Hoàn Kiếm'),
  ]);
  assert.deepEqual(unnumbered.outcome === 'taken' && unnumbered.marks, ['number_not_checked']);
});

await test('a single match with another house number goes to the admin with both numbers', () => {
  const result = resolve('Chả Cá Lã Vọng', '14 Chả Cá, Hoàn Kiếm', [
    listing('Chả Cá Lã Vọng', '17B P. Chả Cá, Hoàn Kiếm'),
  ]);
  assert.equal(result.outcome, 'to_admin');
  assert.equal(result.outcome === 'to_admin' && result.reason, 'house_number_differs');
  assert.equal(result.outcome === 'to_admin' && result.detail, '17b, the source says 14');
});

await test('of several matches the one with the same house number is taken, not the biggest', () => {
  const bigger = listing('Chào Bạn', 'Villa 28, Ngõ 11 - Tô Ngọc Vân, Tây Hồ', 990);
  const right = listing('Chào Bạn', '98 Đ. Tô Ngọc Vân, Tây Hồ', 979);
  const result = resolve('Chào Bạn', '98 Tô Ngọc Vân, Tây Hồ', [bigger, right]);
  assert.equal(result.outcome === 'taken' && result.listing, right);
});

await test('several matches without one agreeing number go to the admin', () => {
  const none = resolve('Chào Bạn', '98 Tô Ngọc Vân', [
    listing('Chào Bạn', '11 Tô Ngọc Vân'),
    listing('Chào Bạn', '12 Tô Ngọc Vân'),
  ]);
  assert.equal(none.outcome === 'to_admin' && none.reason, 'several_matches');

  const two = resolve('Chào Bạn', '98 Tô Ngọc Vân', [
    listing('Chào Bạn', '98 Tô Ngọc Vân'),
    listing('Chào Bạn - Cafe', '98 Đ. Tô Ngọc Vân'),
  ]);
  assert.equal(two.outcome === 'to_admin' && two.reason, 'several_matches');
});

await test('names that agree only without the address also need the house number', () => {
  const sameNumber = resolve('Quán Ngon 2B Tạ Hiện', '2B Tạ Hiện, Hoàn Kiếm', [
    listing('Quán Ngon', '2B Tạ Hiện, Hoàn Kiếm'),
  ]);
  assert.equal(sameNumber.outcome, 'taken');

  const otherNumber = resolve('Miến Lươn Chân Cầm', '1 Chân Cầm', [
    listing('Miến Lươn', '9 P. Chân Cầm, Hoàn Kiếm'),
  ]);
  assert.equal(otherNumber.outcome === 'to_admin' && otherNumber.reason, 'no_match');

  const noNumber = resolve('Phở Thìn', '13 Lò Đúc', [
    listing('Phở Thìn 13 lò đuc', 'Hà Nội, Hai Bà Trưng, P. Lò Đúc, Phở Thìn'),
  ]);
  assert.equal(noNumber.outcome === 'to_admin' && noNumber.reason, 'no_match');
});

await test('another business on the same street is never taken', () => {
  const result = resolve('Bún chửi Ngô Sĩ Liên', '41 Ngô Sĩ Liên, Đống Đa', [
    listing('Bún Thang Bà Tổng', '41 Ngô Sỹ Liên, Văn Miếu'),
    listing('Quán Ăn Ngon', '41 Ngô Sỹ Liên'),
  ]);
  assert.equal(result.outcome === 'to_admin' && result.reason, 'no_match');
  assert.equal(result.outcome === 'to_admin' && result.suggestions.length, 2);
});

await test('a candidate without a street is never resolved by rule', () => {
  const sameName = [listing('Phở Gà Nguyệt', '5b P. Phủ Doãn, Hoàn Kiếm')];
  for (const address of ['', 'Ngõ 11', '5B', 'Hoàn Kiếm', 'Phủ Doãn, Hoàn Kiếm']) {
    const result = resolve('Phở Gà Nguyệt', address, sameName);
    assert.equal(result.outcome === 'to_admin' && result.reason, 'no_street', address);
    assert.deepEqual(result.outcome === 'to_admin' && result.suggestions, sameName);
  }
});

await test('only the first five listings are compared', () => {
  const others = [1, 2, 3, 4, 5].map((n) => listing(`Quán ${n}`, `${n} Phủ Doãn`));
  const sixth = listing('Phở Gà Nguyệt', '5B Phủ Doãn');
  const result = resolve('Phở Gà Nguyệt', '5B Phủ Doãn', [...others, sixth]);
  assert.equal(result.outcome === 'to_admin' && result.reason, 'no_match');
  assert.deepEqual(result.outcome === 'to_admin' && result.suggestions, others);
});

await test('a taken listing with fewer than 50 ratings is marked, with 50 it is not', () => {
  const marks = (ratingCount: number | null) => {
    const result = resolve('Phở Gà Nguyệt', '5B Phủ Doãn', [
      listing('Phở Gà Nguyệt', '5B Phủ Doãn', ratingCount),
    ]);
    return result.outcome === 'taken' && result.marks;
  };
  assert.deepEqual(marks(49), ['few_ratings']);
  assert.deepEqual(marks(50), []);
  assert.deepEqual(marks(null), ['few_ratings']);
});

await test('no listings at all go to the admin as no match', () => {
  const result = resolve('Phở Gà Nguyệt', '5B Phủ Doãn', []);
  assert.equal(result.outcome === 'to_admin' && result.reason, 'no_match');
});

for (const probeCase of PROBE_CASES) {
  const { query, name, address, listings, expected } = probeCase;
  await test(`probe, ${query}: ${name}`, () => {
    const returned = listings.map((l) => listing(l.name, l.address, l.ratingCount));
    const result = resolve(name, address, returned);
    const actual =
      result.outcome === 'taken'
        ? { taken: returned.indexOf(result.listing), marks: result.marks }
        : { admin: result.reason };
    assert.deepEqual(actual, expected);
  });
}

await test('an alley number with "/" is one house number, and a corner address is still two parts', () => {
  assert.deepEqual(candidateStreet('12/5 Nguyễn Trãi, Quận 5'), {
    streets: ['nguyen trai'],
    houseNumber: '12/5',
  });
  for (const other of ['12/9 Nguyễn Trãi, Quận 5', '12 Nguyễn Trãi, Quận 5']) {
    const result = resolve('Quán Mộc', '12/5 Nguyễn Trãi, Quận 5', [listing('Quán Mộc', other)]);
    assert.equal(result.outcome === 'to_admin' && result.reason, 'house_number_differs', other);
  }
  assert.deepEqual(candidateStreet('Ngõ 12/5 Chùa Láng'), {
    streets: ['chua lang'],
    houseNumber: null,
  });
  assert.deepEqual(listingStreets('Hàng Điếu/87 P. Cửa Đông'), {
    streets: ['hang dieu', 'cua dong'],
    houseNumber: '87',
  });
});

await test('a house number may be a range or carry a letter and digits', () => {
  assert.equal(candidateStreet('12-14 Hàng Bạc').houseNumber, '12-14');
  assert.equal(candidateStreet('12A1 Lý Nam Đế').houseNumber, '12a1');
  const result = resolve('Quán Mộc', '12-14 Hàng Bạc', [listing('Quán Mộc', '12-14 P. Hàng Bạc')]);
  assert.equal(result.outcome, 'taken');
});

await test('a numbered ward is neither a house number nor a street', () => {
  assert.deepEqual(listingStreets('Nguyễn Trãi, P. 5, Quận 5'), {
    streets: ['nguyen trai', 'quan 5'],
    houseNumber: null,
  });
  assert.deepEqual(candidateStreet('P. 5, Quận 5').streets, []);
  const result = resolve('Quán Mộc', '5 Nguyễn Trãi, Quận 5', [
    listing('Quán Mộc', 'Nguyễn Trãi, P. 5, Quận 5'),
  ]);
  assert.deepEqual(result.outcome === 'taken' && result.marks, ['number_not_checked']);
});

await test('a numbered street is named by its number, which is not a house number', () => {
  assert.deepEqual(listingStreets('Đ. 5, Bình Tân'), {
    streets: ['5', 'binh tan'],
    houseNumber: null,
  });
  assert.deepEqual(candidateStreet('12 Đường số 5'), { streets: ['5'], houseNumber: '12' });
  assert.deepEqual(candidateStreet('120 Đường 3 Tháng 2'), {
    streets: ['3 thang 2'],
    houseNumber: '120',
  });
  assert.deepEqual(candidateStreet('Số 5 Hàng Bài'), { streets: ['hang bai'], houseNumber: '5' });
});

await test('a street word written against its name is still a street word', () => {
  assert.deepEqual(listingStreets('14 P.Hàng Gà, Hoàn Kiếm').streets, ['hang ga', 'hoan kiem']);
  assert.deepEqual(candidateStreet('10 Đ.Võ Chí Công').streets, ['vo chi cong']);
  assert.deepEqual(candidateStreet('Ng.Trung Yên').streets, ['trung yen']);
});

await test('"Phố cổ" is an area, not a street', () => {
  assert.deepEqual(candidateStreet('Phố cổ Hà Nội, Hoàn Kiếm').streets, []);
  assert.deepEqual(listingStreets('50 P. Hàng Vải, Phố cổ Hà Nội, Hoàn Kiếm').streets, [
    'hang vai',
    'hoan kiem',
  ]);
  const result = resolve('Phở Khôi Hói', 'Phố cổ Hà Nội, Hoàn Kiếm', [
    listing('Phở Khôi Hói', '50 P. Hàng Vải, Phố cổ Hà Nội, Hoàn Kiếm'),
  ]);
  assert.equal(result.outcome === 'to_admin' && result.reason, 'no_street');
});

await test('two names that both have a tail must agree on it', () => {
  assert.equal(namesAgreeFully('Bún Chả - Hương Liên', 'Bún Chả - Đắc Kim', HANOI), null);
  assert.equal(
    namesAgreeFully('Bún Chả - Hương Liên', 'Bún Chả | Hương Liên', HANOI),
    'with_marks',
  );
  const result = resolve('Bún Chả - Hương Liên', '24 Lê Văn Hưu', [
    listing('Bún Chả - Đắc Kim', '24 Lê Văn Hưu'),
  ]);
  assert.equal(result.outcome === 'to_admin' && result.reason, 'no_match');
});

await test('only the whole street name is taken out of a name, not its short form', () => {
  const short = resolve('Cơm Thanh', '6 Đường Thành', [listing('Cơm', '6 P. Đường Thành')]);
  assert.equal(short.outcome === 'to_admin' && short.reason, 'no_match');
  const whole = resolve('Quán Ngon Đường Thành', '6B Đường Thành', [
    listing('Quán Ngon', '6B P. Đường Thành'),
  ]);
  assert.equal(whole.outcome, 'taken');
});

await test('an alley number may carry a letter before the "/" and spaces around it', () => {
  assert.equal(candidateStreet('12A/5 Nguyễn Trãi').houseNumber, '12a/5');
  assert.equal(candidateStreet('12 / 5 Nguyễn Trãi').houseNumber, '12/5');
  const pairs = [
    ['12A/5 Nguyễn Trãi', '12A/9 Nguyễn Trãi'],
    ['15B/3 Lê Thánh Tôn', '15B Lê Thánh Tôn'],
    ['12 / 5 Nguyễn Trãi', '12 / 9 Nguyễn Trãi'],
  ] as const;
  for (const [ours, theirs] of pairs) {
    const result = resolve('Quán Mộc', ours, [listing('Quán Mộc', theirs)]);
    assert.equal(result.outcome === 'to_admin' && result.reason, 'house_number_differs', ours);
  }
});

await test('a long run of digits and "/" is read at once', () => {
  const token = `${'11111/'.repeat(11)}11111.`;
  const started = performance.now();
  assert.equal(candidateStreet(`${token} Hàng Bạc`).houseNumber, null);
  assert.ok(performance.now() - started < 100, 'the house number pattern must not backtrack');
});

await test('"Phố cổ" is an area only alone or before a two-word name', () => {
  assert.deepEqual(listingStreets('Phố cổ, Hoàn Kiếm').streets, ['hoan kiem']);
  assert.deepEqual(listingStreets('Phố cổ Hội An').streets, []);
  assert.deepEqual(candidateStreet('12 phố Cổ Linh'), { streets: ['co linh'], houseNumber: '12' });
  const result = resolve('Quán Mộc', '12 phố Cổ Linh', [listing('Quán Mộc', '12 P. Cổ Linh')]);
  assert.equal(result.outcome, 'taken');
});
