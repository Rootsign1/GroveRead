(function () {
  const GroveRead = (window.GroveRead = window.GroveRead || {});

  function _models() {
    return GroveRead.Models;
  }

  function _getLogSeconds(log) {
    if (!log) return 0;
    const rawSec = Number(log.seconds);
    if (Number.isFinite(rawSec) && rawSec >= 0) {
      return Math.round(rawSec);
    }
    const rawMin = Number(log.minutes);
    if (Number.isFinite(rawMin) && rawMin >= 0) {
      return Math.round(rawMin * 60);
    }
    return 0;
  }

  function _buildLogMap(logs) {
    const map = new Map();
    if (!Array.isArray(logs)) return map;
    for (let i = 0; i < logs.length; i++) {
      const log = logs[i];
      if (!log || !log.date) continue;
      map.set(String(log.date), log);
    }
    return map;
  }

  function computeSummary(logs, books, goalMinutes) {
    const Models = _models();
    const goal = Math.max(1, Number(goalMinutes) || 20);
    const goalSeconds = goal * 60;
    const logMap = _buildLogMap(logs);
    const today = Models.todayStr();
    const yesterday = Models.shiftDate(today, -1);

    const todayLog = logMap.get(today) || null;
    const todaySeconds = _getLogSeconds(todayLog);
    const todayMinutes = Math.floor(todaySeconds / 60);
    const goalReached = todaySeconds >= goalSeconds;
    const rawPct = Math.round((todaySeconds / goalSeconds) * 100);
    const goalPercent = goalReached ? 100 : Math.min(99, Math.max(0, rawPct));
    const todayGroveSyncedMinutes = Math.max(
      0,
      Math.round(Number(todayLog && todayLog.groveSyncedMinutes) || 0)
    );

    let totalSeconds = 0;
    const reachedDates = new Set();

    logMap.forEach((log, date) => {
      const sec = _getLogSeconds(log);
      totalSeconds += sec;
      if (sec >= goalSeconds) {
        reachedDates.add(date);
      }
    });

    // Gentle current streak: active through today, or through yesterday if today not yet reached
    let currentStreak = 0;
    let cursor = reachedDates.has(today)
      ? today
      : (reachedDates.has(yesterday) ? yesterday : null);
    while (cursor && reachedDates.has(cursor)) {
      currentStreak += 1;
      cursor = Models.shiftDate(cursor, -1);
    }

    // Longest historical consecutive goal-reached streak
    const sortedReached = Array.from(reachedDates).sort();
    let longestStreak = 0;
    let run = 0;
    let prevDate = null;
    for (let i = 0; i < sortedReached.length; i++) {
      const d = sortedReached[i];
      if (prevDate && Models.shiftDate(prevDate, 1) === d) {
        run += 1;
      } else {
        run = 1;
      }
      if (run > longestStreak) {
        longestStreak = run;
      }
      prevDate = d;
    }
    if (currentStreak > longestStreak) {
      longestStreak = currentStreak;
    }

    const bookList = Array.isArray(books) ? books : [];
    const totalBooks = bookList.length;
    let finishedBooks = 0;
    for (let i = 0; i < bookList.length; i++) {
      const b = bookList[i];
      const pct = Number(b && b.progress && b.progress.percent) || 0;
      if (pct >= 99) {
        finishedBooks += 1;
      }
    }

    return {
      todaySeconds,
      todayMinutes,
      goalMinutes: goal,
      goalPercent,
      goalReached,
      currentStreak,
      longestStreak,
      totalMinutes: Math.floor(totalSeconds / 60),
      totalBooks,
      finishedBooks,
      todayGroveSyncedMinutes
    };
  }

  function buildMonthHeatmap(logs, monthKey, goalMinutes) {
    const Models = _models();
    const goal = Math.max(1, Number(goalMinutes) || 20);
    const key = monthKey || Models.getMonthKey(Models.todayStr());
    const parts = String(key).split('-').map(Number);
    const year = parts[0] || new Date().getFullYear();
    const month = parts[1] || (new Date().getMonth() + 1);
    const normalizedKey = `${year}-${Models.pad2(month)}`;

    const logMap = _buildLogMap(logs);
    const firstDay = new Date(year, month - 1, 1, 12, 0, 0, 0);
    const firstWeekday = (firstDay.getDay() + 6) % 7; // Monday = 0 .. Sunday = 6
    const daysInMonth = new Date(year, month, 0, 12, 0, 0, 0).getDate();

    const days = [];
    for (let day = 1; day <= daysInMonth; day++) {
      const date = `${year}-${Models.pad2(month)}-${Models.pad2(day)}`;
      const sec = _getLogSeconds(logMap.get(date));
      const minutes = Math.floor(sec / 60);

      let level = 0;
      if (minutes > 0 || sec > 0) {
        if (minutes < goal) {
          level = 1;
        } else if (minutes < goal * 1.5) {
          level = 2;
        } else if (minutes < goal * 2.5) {
          level = 3;
        } else {
          level = 4;
        }
      }

      days.push({
        date,
        day,
        minutes,
        level
      });
    }

    return {
      monthKey: normalizedKey,
      label: Models.formatMonthCN(normalizedKey),
      firstWeekday,
      days
    };
  }

  function buildRecent14Days(logs, goalMinutes) {
    const Models = _models();
    const goal = Math.max(1, Number(goalMinutes) || 20);
    const goalSeconds = goal * 60;
    const logMap = _buildLogMap(logs);
    const today = Models.todayStr();
    const result = [];

    for (let i = 13; i >= 0; i--) {
      const date = Models.shiftDate(today, -i);
      const d = Models.parseDateStr(date);
      const sec = _getLogSeconds(logMap.get(date));
      const minutes = Math.floor(sec / 60);

      result.push({
        date,
        label: `${d.getMonth() + 1}/${d.getDate()}`,
        minutes,
        reached: sec >= goalSeconds
      });
    }

    return result;
  }

  GroveRead.Stats = {
    computeSummary,
    buildMonthHeatmap,
    buildRecent14Days
  };
})();
