/* QA-only: seed approved messages so the sky can be visually reviewed.
   Run: node scripts/seed-qa.js  — then wipe with: node scripts/seed-qa.js --wipe */

import { db, q, run } from '../server/db.js';
import { generateStar } from '../server/stars.js';

const MESSAGES = [
  ['بابا، هرچی یاد گرفتم از سکوت‌های تو بود.', 'امیر'],
  ['دوستت دارم، حتی اگه هیچ‌وقت نگفتم.', null],
  ['ممنونم که زحمت‌کشیدی تا من راحت باشم.', 'نگار'],
  ['پدرم، غیبت نکن؛ دلم تنگ می‌شود.', 'کیان'],
  ['هر وقت مشکل داشتم، اول تو آرومم کردی.', 'سارا'],
  ['بابا جان، سلامت باشی. فدای سرت.', null],
  ['اشتباهاتم رو ببخش، تو بهترین پدر دنیایی.', 'علی'],
  ['چقدر دلم می‌خواد یه بار دیگه دستتو بگیرم.', 'مریم'],
  ['تو سرمای زندگیم گرمترین لحاف بودی.', null],
  ['بابا، قول می‌دم ادامه بدم، مثل خودت.', 'آرش'],
  ['نگران نباش، بزرگ شدم و ایستادم.', 'النا'],
  ['ممنون که بدون حرف، همه‌چیز رو فهمیدی.', null],
  ['پدر عزیزم، سفرت پر از سلامتی باشد.', 'حسام'],
  ['دستات رو می‌بوسم، دستایی که برای من کار کرد.', 'زهرا'],
  ['بعضی شب‌ها فقط می‌خوام صدات رو بشنوم.', null],
  ['بابا بودن یعنی ایستادن، تو ایستادی.', 'پارسا'],
  ['از تو یاد گرفتم مرد بودن یعنی مهربان بودن.', null],
  ['هرچی دارم، از زحمت‌های توست، پدرم.', 'مبینا'],
  ['دوستت دارم بیشتر از اونی که فکر می‌کنی.', 'رها'],
  ['کاش یه روز بتونم جواب زحماتت رو بدم.', null],
  ['بابا، خسته نشو. ما پشتتیم.', 'نویان'],
  ['تو اولین قهرمان زندگی من بودی و هستی.', 'ملیکا'],
  ['سکوتت بلندترین حرف‌های دنیا بود، فهمیدم.', null],
  ['پدر، مراقب خودت باش؛ دنیای منی.', 'سامیار'],
  ['ممنونم که هیچ‌وقت تنهام نذاشتی.', 'یسنا'],
  ['بابا، رفتنی نیستی؛ تو توی خاطره‌ام هستی.', null],
  ['یه بار دیگه بگو دوستت دارم، لازم دارم.', 'کیانا'],
  ['زیر سایه‌ات هیچ‌وقت نترسیدم، پدرم.', 'آراد'],
  ['همه‌چیز رو مدیون صبوری توأم.', null],
  ['پدرم، ببخش که دیر فهمیدم.', 'نیلوفر'],
  ['بابا، تو رو با تمام قلبم دوست دارم.', 'روان'],
  ['هر ستاره آسمان، یاد تو را دارد، پدر.', null],
  ['دستای پینه‌بسته‌ات رو هیچ‌وقت فراموش نمی‌کنم.', 'آتوسا'],
  ['ممنون که با شعر و قصه بزرگم کردی.', 'کیارش'],
  ['پدر عزیزم، امیدوارم به اندازه‌ای که دوستم داشتی، دوستت داشته باشم.', null],
  ['بابا، دلم برات تنگ شده. برگرد.', 'تاژ'],
  ['تو یاد دادی چطور سرپا بمونم، پدرم.', 'الینا'],
  ['زندگی بدون تو سخته، ولی جنگیدن رو از تو یاد گرفتم.', null],
  ['پدرم، سایه‌ات روی سرم همیشه باشد.', 'آرین'],
  ['بابا جان، ممنون از همه‌چیز. دوستت دارم.', 'نگین'],
];

const PENDING = [
  ['این پیام در انتظار بررسی است و نباید دیده شود.', 'تست'],
  ['پیام دوم در انتظار تأیید.', null],
  ['پیام سوم برای آزمون مدیریت.', 'مدیر تست'],
];

function wipe() {
  db.exec('DELETE FROM messages');
  console.log('wiped all messages');
}

function seed() {
  const now = Date.now();
  let approved = 0;
  db.exec('BEGIN');
  try {
    MESSAGES.forEach(([message, nickname], i) => {
      const createdAt = now - (MESSAGES.length - i) * 3600_000 * 7;
      const info = run(
        'INSERT INTO messages (message, nickname, status, created_at) VALUES (?, ?, ?, ?)',
        message, nickname, 'pending', createdAt
      );
      const id = Number(info.lastInsertRowid);
      const positions = q("SELECT star_x AS x, star_y AS y FROM messages WHERE status='approved' AND star_x IS NOT NULL");
      const star = generateStar(id, positions);
      const approvedAt = createdAt + 1800_000;
      run(
        `UPDATE messages SET status='approved', star_x=?, star_y=?, star_size=?, star_color=?,
 star_twinkle=?, approved_at=?, reviewed_at=? WHERE id=?`,
        star.x, star.y, star.size, star.color, star.twinkle, approvedAt, approvedAt, id
      );
      approved++;
    });

    PENDING.forEach(([message, nickname], i) => {
      run(
        'INSERT INTO messages (message, nickname, status, created_at) VALUES (?, ?, ?, ?)',
        message, nickname, 'pending', now - i * 600_000
      );
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  console.log(`seeded ${approved} approved, ${PENDING.length} pending`);
}

if (process.argv.includes('--wipe')) wipe();
else seed();
