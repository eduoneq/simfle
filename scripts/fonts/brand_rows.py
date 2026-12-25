"""첫 페이지 브랜드 줄 글꼴을 화면에 나오는 글자만 담아 다시 받습니다.

src/features/landing/LandingPage.tsx 의 BRANDS·BRAND_FONTS 를 바꾸면 같은 값으로 아래 두 목록을 고친 뒤 실행:
    python3 scripts/fonts/brand_rows.py
결과: public/fonts/brand-rows/*.woff2, src/styles/brand-row-fonts.css (모두 SIL OFL 1.1 글꼴)
"""
import os
import re
import urllib.parse
import urllib.request

BRANDS = ['메디큐브', '메디힐', '셀리맥스', '에스네이처', '이니스프리', '에이프릴스킨', '달바', '구달', '넘버즈인', '라운드랩',
          '브링그린', '더마토리', '프리메라', '아렌시아', 'JM솔루션', '오호라', '클라뷰', '다슈', '닥터포헤어', '닥터디퍼런트',
          '마녀공장', '스킨1004', '코스알엑스', '아비브', '바이오힐보', '성분에디터', '아로마티카', '코스노리', '토리든', '아누아']
FONTS = [('Black Han Sans', 400), ('Noto Serif KR', 900), ('Do Hyeon', 400), ('Gothic A1', 900), ('Nanum Myeongjo', 800), ('Hahmlet', 700)]
UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'


def main() -> None:
    masked = [b[0] + '*' + b[2:] for b in BRANDS]  # 두 번째 글자를 *로 가림(화면과 같게)
    chars = ''.join(dict.fromkeys(''.join(masked)))
    os.makedirs('public/fonts/brand-rows', exist_ok=True)
    css = ['/* 첫 페이지 브랜드 줄 글꼴 — 화면에 나오는 글자만 담은 부분 글꼴(Google Fonts text= 로 받아 저장, SIL OFL 1.1). */']
    for family, weight in FONTS:
        url = 'https://fonts.googleapis.com/css2?family=' + family.replace(' ', '+') + f':wght@{weight}&display=swap&text=' + urllib.parse.quote(chars)
        sheet = urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=20).read().decode()
        (src,) = re.findall(r'url\((https://[^)]+)\)', sheet)
        name = family.lower().replace(' ', '-') + f'-{weight}.woff2'
        data = urllib.request.urlopen(urllib.request.Request(src, headers={'User-Agent': UA}), timeout=20).read()
        with open('public/fonts/brand-rows/' + name, 'wb') as f:
            f.write(data)
        css.append(f"@font-face {{ font-family: '{family}'; font-style: normal; font-weight: {weight}; font-display: swap; src: url('/fonts/brand-rows/{name}') format('woff2'); }}")
        print(family, weight, len(data))
    with open('src/styles/brand-row-fonts.css', 'w', encoding='utf-8') as f:
        f.write('\n'.join(css) + '\n')


if __name__ == '__main__':
    main()
