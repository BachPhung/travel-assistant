// What Google returned for the 25 Hanoi calibration places on 2026-12-26 (name only), and for four of
// them again on 2026-12-27 with the street in the query. The expected outcome of each was written
// down from the rules of specs/features/restaurant-curation.md before the matching code existed.

export type ProbeCase = {
  readonly query: 'name only' | 'with the street';
  readonly name: string;
  readonly address: string;
  readonly listings: readonly {
    readonly name: string;
    readonly address: string;
    readonly ratingCount: number;
  }[];
  readonly expected:
    { readonly taken: number; readonly marks: readonly string[] } | { readonly admin: string };
};

export const PROBE_CASES: readonly ProbeCase[] = [
  {
    query: 'name only',
    name: 'Phở Gà Nguyệt',
    address: '5B Phủ Doãn, Hoàn Kiếm',
    listings: [
      {
        name: 'Phở Gà Nguyệt',
        address: '5b P. Phủ Doãn, Hoàn Kiếm, Hà Nội 100000',
        ratingCount: 3927,
      },
    ],
    expected: { taken: 0, marks: [] },
  },
  {
    query: 'name only',
    name: 'Phở Khôi Hói',
    address: '50 Hàng Vải, Hoàn Kiếm',
    listings: [
      {
        name: 'Phở Khôi Hói',
        address: '50 P. Hàng Vải, Phố cổ Hà Nội, Hoàn Kiếm, Hà Nội',
        ratingCount: 1655,
      },
    ],
    expected: { taken: 0, marks: [] },
  },
  {
    query: 'name only',
    name: 'Phở 10 Lý Quốc Sư',
    address: '10 Lý Quốc Sư, Hoàn Kiếm',
    listings: [
      {
        name: 'Phở 10 Lý Quốc Sư',
        address: '10 P. Lý Quốc Sư, Hoàn Kiếm, Hà Nội',
        ratingCount: 12900,
      },
      {
        name: 'Phở 10 Lý Quốc Sư',
        address: 'N2A, 2A Đ. Hoàng Minh Giám, Trung Hòa Nhân Chính, Yên Hòa, Hà Nội',
        ratingCount: 3015,
      },
      {
        name: 'Phở Lý Quốc Sư',
        address: '10 Đ. Võ Chí Công, Tây Hồ, Hà Nội 100000',
        ratingCount: 3752,
      },
    ],
    expected: { taken: 0, marks: [] },
  },
  {
    query: 'name only',
    name: 'Phở Gia Truyền Bát Đàn',
    address: '49 Bát Đàn, Hoàn Kiếm',
    listings: [
      {
        name: 'Phở Gia Truyền Bát Đàn',
        address: '49 P. Bát Đàn, Phố cổ Hà Nội, Hoàn Kiếm, Hà Nội',
        ratingCount: 5832,
      },
      {
        name: 'Phở Gia Truyền Bát Sứ',
        address: '60 P. Bát Sứ, Phố cổ Hà Nội, Hoàn Kiếm, Hà Nội',
        ratingCount: 9,
      },
    ],
    expected: { taken: 0, marks: [] },
  },
  {
    query: 'name only',
    name: 'Bún Chả Ta',
    address: '21 Nguyễn Hữu Huân, Hoàn Kiếm',
    listings: [
      {
        name: 'Bun Cha Ta Hanoi',
        address: '21 P. Nguyễn Hữu Huân, Phố cổ Hà Nội, Hoàn Kiếm, Hà Nội',
        ratingCount: 5579,
      },
    ],
    expected: { taken: 0, marks: ['name_without_marks'] },
  },
  {
    query: 'name only',
    name: 'Tuyết Bún Chả 34',
    address: '34 Hàng Than, Ba Đình',
    listings: [
      {
        name: 'Tuyết Bún Chả 34',
        address: 'Hàng Than/34 P. Nguyễn Trung Trực, Ba Đình, Hà Nội',
        ratingCount: 777,
      },
    ],
    expected: { taken: 0, marks: [] },
  },
  {
    query: 'name only',
    name: 'Chả Cá Thăng Long',
    address: '6B Đường Thành, Hoàn Kiếm',
    listings: [
      {
        name: 'Chả Cá Thăng Long',
        address: '17A P. Chả Cá, Phố cổ Hà Nội, Hoàn Kiếm, Hà Nội 11016',
        ratingCount: 112,
      },
    ],
    expected: { admin: 'no_match' },
  },
  {
    query: 'name only',
    name: 'Miến Lươn Đông Thịnh',
    address: '87 Hàng Điếu, Hoàn Kiếm',
    listings: [
      {
        name: 'Miến lươn Đông Thịnh',
        address: 'Hàng Điếu/87 P. Cửa Đông, Phố cổ Hà Nội, Hoàn Kiếm, Hà Nội',
        ratingCount: 1463,
      },
    ],
    expected: { taken: 0, marks: [] },
  },
  {
    query: 'name only',
    name: 'Miến Lươn Chân Cầm',
    address: '1 Chân Cầm, Hoàn Kiếm',
    listings: [
      {
        name: 'Miến Lươn Chân Cầm',
        address: '1 P. Chân Cầm, Hoàn Kiếm, Hà Nội 100000',
        ratingCount: 659,
      },
      {
        name: 'Quán Miến Lươn Phủ Doãn',
        address: '9 P. Phủ Doãn, Hoàn Kiếm, Hà Nội',
        ratingCount: 347,
      },
      {
        name: 'Miến lươn Chân Cầm cs 2',
        address: '77 P. Đào Tấn, Giảng Võ, Hà Nội',
        ratingCount: 19,
      },
    ],
    expected: { taken: 0, marks: [] },
  },
  {
    query: 'name only',
    name: 'Bánh Cuốn Gia Truyền Thanh Vân',
    address: '14 Hàng Gà, Hoàn Kiếm',
    listings: [
      {
        name: 'Bánh Cuốn Gia Truyền Thanh Vân',
        address: '14 P P. Hàng Gà, Phố cổ Hà Nội, Hoàn Kiếm, Hà Nội',
        ratingCount: 882,
      },
      {
        name: 'Bánh cuốn gia truyền Thanh Vân',
        address: '128 Trần Nhật Duật, Phố cổ Hà Nội, Hoàn Kiếm, Hà Nội',
        ratingCount: 104,
      },
      {
        name: 'Bánh Cuốn Gia Truyền Thanh Vân - Tuệ Tĩnh',
        address: 'P. Tuệ Tĩnh/48 P. Bùi Thị Xuân, Hai Bà Trưng, Hà Nội',
        ratingCount: 42,
      },
    ],
    expected: { taken: 0, marks: [] },
  },
  {
    query: 'name only',
    name: 'Mr Bảy Miền Tây',
    address: '79 Hàng Điếu, Hoàn Kiếm',
    listings: [
      {
        name: 'Mr Bảy Miền Tây - Bánh Xèo',
        address: '79 Hàng Điếu, Phố cổ Hà Nội, Hoàn Kiếm, Hà Nội',
        ratingCount: 2660,
      },
    ],
    expected: { taken: 0, marks: [] },
  },
  {
    query: 'name only',
    name: 'Chào Bạn',
    address: '98 Tô Ngọc Vân, Tây Hồ',
    listings: [
      {
        name: 'Chào Bạn',
        address: 'Villa 28, Ngõ 11 - Tô Ngọc Vân, Tây Hồ, Hà Nội 100000',
        ratingCount: 990,
      },
      { name: 'Chào Bạn', address: '98 Đ. Tô Ngọc Vân, Tây Hồ, Hà Nội 100000', ratingCount: 979 },
    ],
    expected: { taken: 1, marks: [] },
  },
  {
    query: 'name only',
    name: 'Xới Cơm',
    address: '107 ngõ 36 Láng Hạ, Đống Đa',
    listings: [
      { name: 'Xới Cơm - Tiệm ăn gia đình', address: '36 Láng Hạ, Láng, Hà Nội', ratingCount: 854 },
    ],
    expected: { admin: 'house_number_differs' },
  },
  {
    query: 'name only',
    name: 'Ưu Đàm Chay',
    address: '55 Nguyễn Du, Hai Bà Trưng',
    listings: [
      { name: 'Ưu Đàm Chay', address: '55 Nguyễn Du, Hai Bà Trưng, Hà Nội', ratingCount: 2757 },
    ],
    expected: { taken: 0, marks: [] },
  },
  {
    query: 'name only',
    name: 'Luk Lak',
    address: '4A Lê Thánh Tông, Hoàn Kiếm',
    listings: [
      {
        name: 'Nhà hàng Luk Lak',
        address: '4A P. Lê Thánh Tông, Cửa Nam, Hà Nội 100000',
        ratingCount: 1895,
      },
    ],
    expected: { taken: 0, marks: [] },
  },
  {
    query: 'name only',
    name: 'Tầm Vị',
    address: '4B Yên Thế, Ba Đình',
    listings: [
      {
        name: 'Nhà hàng Tầm Vị',
        address: '4b P. Yên Thế, Văn Miếu - Quốc Tử Giám, Hà Nội',
        ratingCount: 4664,
      },
    ],
    expected: { taken: 0, marks: [] },
  },
  {
    query: 'name only',
    name: 'Bánh Cuốn Bà Hoành',
    address: '66 Tô Hiến Thành, Hai Bà Trưng',
    listings: [
      {
        name: 'Bánh Cuốn Bà Hoành',
        address: '66 P. Tô Hiến Thành, Hai Bà Trưng, Hà Nội',
        ratingCount: 2749,
      },
    ],
    expected: { taken: 0, marks: [] },
  },
  {
    query: 'name only',
    name: 'Bánh Cuốn Bà Xuân',
    address: '16 Hòe Nhai, Ba Đình',
    listings: [
      {
        name: 'Bánh Cuốn Bà Xuân',
        address: '16, Dốc P. Hoè Nhai, Ba Đình, Hà Nội',
        ratingCount: 2065,
      },
    ],
    expected: { taken: 0, marks: [] },
  },
  {
    query: 'name only',
    name: 'Phở Gà Châm',
    address: '64 Yên Ninh, Ba Đình',
    listings: [
      { name: 'Phở gà Châm', address: '68 P. Yên Ninh, Ba Đình, Hà Nội', ratingCount: 169 },
      {
        name: 'Phở Gà Châm',
        address: '136 Đ. Phạm Văn Đồng, Đông Ngạc, Hà Nội 100000',
        ratingCount: 23,
      },
      {
        name: 'Phở Gà Châm',
        address: '97 P. Trần Quốc Toản, Cửa Nam, Hà Nội 100000',
        ratingCount: 17,
      },
    ],
    expected: { admin: 'house_number_differs' },
  },
  {
    query: 'name only',
    name: 'Quán Ăn Ngon',
    address: '18 Phan Bội Châu, Hoàn Kiếm',
    listings: [
      {
        name: 'Quán Ăn Ngon',
        address: '18 P. Phan Bội Châu, Cửa Nam, Hà Nội 111103',
        ratingCount: 6743,
      },
      { name: 'Món ngon Hà Nội', address: '11 Thanh Niên, Ba Đình, Hà Nội 11118', ratingCount: 33 },
      {
        name: 'Quán Ăn Ngon - Hoàng Đạo Thuý',
        address:
          'Tầng 1 Toà nhà 25T2, P. Hoàng Đạo Thúy/25T2 P. Nguyễn Thị Thập, Trung Hòa Nhân Chính, Yên Hòa, Hà Nội 100000',
        ratingCount: 3119,
      },
    ],
    expected: { taken: 0, marks: [] },
  },
  {
    query: 'name only',
    name: 'Bún Ngan Nhàn',
    address: 'Ngõ Trung Yên, Hàng Bạc, Hoàn Kiếm',
    listings: [
      {
        name: 'Bún Ngan Nhàn',
        address: 'số nhà, 11 Ng. Trung Yên, Phố cổ Hà Nội, Hoàn Kiếm, Hà Nội',
        ratingCount: 2451,
      },
    ],
    expected: { taken: 0, marks: ['number_not_checked'] },
  },
  {
    query: 'name only',
    name: 'Bún chửi Ngô Sĩ Liên',
    address: '41 Ngô Sĩ Liên, Đống Đa',
    listings: [
      {
        name: 'Bún Thang Bà Tổng',
        address: '56 Ngô Sỹ Liên, Văn Miếu - Quốc Tử Giám, Hà Nội',
        ratingCount: 666,
      },
      {
        name: 'Bún chả bán cân Bộ Hiền',
        address: '28 Ngô Sỹ Liên, Văn Miếu - Quốc Tử Giám, Hà Nội 160000',
        ratingCount: 26,
      },
      {
        name: 'Chợ Ngô Sỹ Liên',
        address: '33 Y Miếu, Văn Miếu - Quốc Tử Giám, Hà Nội',
        ratingCount: 34,
      },
    ],
    expected: { admin: 'no_match' },
  },
  {
    query: 'name only',
    name: 'Quán Ngon 2B Tạ Hiện',
    address: '2B Tạ Hiện, Hoàn Kiếm',
    listings: [
      {
        name: 'Quán Ngon',
        address: '2B Tạ Hiện, Phố cổ Hà Nội, Hoàn Kiếm, Hà Nội',
        ratingCount: 8,
      },
    ],
    expected: { taken: 0, marks: ['few_ratings'] },
  },
  {
    query: 'name only',
    name: 'Chả Cá Lã Vọng',
    address: '14 Chả Cá, Hoàn Kiếm',
    listings: [
      {
        name: 'Vua Chả Cá Nguyễn Thị Định',
        address: '48 P. Nguyễn Thị Định, Yên Hòa, Hà Nội 100000',
        ratingCount: 9139,
      },
      {
        name: 'Vua Chả Cá',
        address: 'Trần Thái Tông/76 P. Dịch Vọng Hậu, làng Vòng, Cầu Giấy, Hà Nội',
        ratingCount: 5514,
      },
      {
        name: 'Vua Chả Cá',
        address: '9 Lý Thường Kiệt, Cửa Nam, Hà Nội 100000',
        ratingCount: 6793,
      },
    ],
    expected: { admin: 'no_match' },
  },
  {
    query: 'name only',
    name: 'Phở Thìn',
    address: '13 Lò Đúc, Hai Bà Trưng',
    listings: [
      {
        name: 'Phở Thìn Bờ Hồ',
        address: '19 P. Hàng Vôi, French Quarter, Hoàn Kiếm, Hà Nội',
        ratingCount: 3771,
      },
      {
        name: 'Phở Thìn Bờ Hồ',
        address: '1 P. Hàng Tre, Phố cổ Hà Nội, Hoàn Kiếm, Hà Nội',
        ratingCount: 771,
      },
      {
        name: 'Phở Thìn 13 lò đuc',
        address: 'Hà Nội, Hai Bà Trưng, P. Lò Đúc, Phở Thìn',
        ratingCount: 14,
      },
    ],
    expected: { admin: 'no_match' },
  },
  {
    query: 'with the street',
    name: 'Chào Bạn',
    address: '98 Tô Ngọc Vân, Tây Hồ',
    listings: [
      { name: 'Chào Bạn', address: '98 Đ. Tô Ngọc Vân, Tây Hồ, Hà Nội 100000', ratingCount: 979 },
      {
        name: 'Chào Bạn',
        address: 'Villa 28, Ngõ 11 - Tô Ngọc Vân, Tây Hồ, Hà Nội 100000',
        ratingCount: 990,
      },
    ],
    expected: { taken: 0, marks: [] },
  },
  {
    query: 'with the street',
    name: 'Bún chửi Ngô Sĩ Liên',
    address: '41 Ngô Sĩ Liên, Đống Đa',
    listings: [
      {
        name: 'Bún Thang Bà Tổng',
        address: '56 Ngô Sỹ Liên, Văn Miếu - Quốc Tử Giám, Hà Nội',
        ratingCount: 666,
      },
      {
        name: 'Chợ Ngô Sỹ Liên',
        address: '33 Y Miếu, Văn Miếu - Quốc Tử Giám, Hà Nội',
        ratingCount: 34,
      },
      {
        name: 'Bún Ngan Nhàn',
        address: 'số nhà, 11 Ng. Trung Yên, Phố cổ Hà Nội, Hoàn Kiếm, Hà Nội',
        ratingCount: 2451,
      },
    ],
    expected: { admin: 'no_match' },
  },
  {
    query: 'with the street',
    name: 'Chả Cá Lã Vọng',
    address: '14 Chả Cá, Hoàn Kiếm',
    listings: [
      {
        name: 'Chả Cá Lã Vọng',
        address: '17B P. Chả Cá, Phố cổ Hà Nội, Hoàn Kiếm, Hà Nội 100000',
        ratingCount: 11,
      },
      {
        name: 'Chả Cá Hàng Sơn',
        address: '24 P. Tông Đản, French Quarter, Hoàn Kiếm, Hà Nội 100000',
        ratingCount: 1177,
      },
      {
        name: 'Chả Cá Lăng Ngon 3B cơ sở 1',
        address: '115B P. Phùng Hưng, Phố cổ Hà Nội, Hoàn Kiếm, Hà Nội 00084',
        ratingCount: 241,
      },
    ],
    expected: { admin: 'house_number_differs' },
  },
  {
    query: 'with the street',
    name: 'Phở Thìn',
    address: '13 Lò Đúc, Hai Bà Trưng',
    listings: [
      {
        name: 'Phở Thìn 13 lò đuc',
        address: 'Hà Nội, Hai Bà Trưng, P. Lò Đúc, Phở Thìn',
        ratingCount: 14,
      },
      {
        name: 'Phở Thìn 13 Lò Đúc',
        address: '13 P. Lò Đúc, Hai Bà Trưng, Hà Nội',
        ratingCount: 12,
      },
      { name: 'Phở Thìn 13 Lò Đúc', address: '41 Đ. Cổ Linh, Long Biên, Hà Nội', ratingCount: 87 },
    ],
    expected: { taken: 1, marks: ['few_ratings'] },
  },
];
