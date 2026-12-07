/* global jQuery */
(function ($) {
  'use strict';

  var EVN_ENDPOINT = 'https://www.cskh.evnspc.vn/TraCuu/GetThongTinLichNgungGiamCungCapDien';

  // Dán URL Cloudflare Worker miễn phí (từ file cloudflare-worker.js) vào đây
  // để mọi lần truy cập GitHub Pages đều tự động tra cứu trạng thái mới nhất:
  // Ví dụ: 'https://evnspc-proxy.tenban.workers.dev/?url='
  var DEFAULT_PROXY_URL = 'https://evnspc-proxy.megadragon-thanh.workers.dev/?url=';

  var STORAGE_STATIONS_KEY = 'evnspc_custom_stations_v1';
  var STORAGE_PROXY_KEY = 'evnspc_cors_proxy_v1';

  var DEFAULT_STATIONS_RAW = [
    'BTN0104 PB02070071536',
    'BTN0164 PB02070078854',
    'BTN0223 PB02070086411',
    'BTN0223-11 PB02070111121',
    'BTN0235 PB02070088111',
    'BTN0235-11 PB02070095737',
    'BTN0302 PB02070048634',
    'BTN0302-11 PB02070111120',
    'BTN0352 PB02070052215',
    'BTN0352-11 PB02070109232',
    'BTN0407 PB02070090114',
    'BTN0424 PB02070090848',
    'BTN0428-12 PB02070109299',
    'BTN0428-13 PB02070109532',
    'BTN0451 PB02070094017',
    'BTN0451-11 PB02070110111',
    'BTN0453-11 PB02070103992',
    'BTN0534 PB02070096087',
    'BTN0539 PB02070095864',
    'BTN0581-11 PB02070108357',
    'BTN0587 PB02070101006',
    'BTN0590 PB02070103224',
    'BTN0628 PB02070111481',
    'BTN0638 PB02070109236'
  ].join('\n');

  var state = {
    stations: [],
    resultsMap: {}, // customerCode -> parsed result
    unitResults: {}, // unitCode -> parsed result
    filterStatus: 'all',
    searchQuery: '',
    sortBy: 'status',
    sortDir: 'asc',
    activeTab: 'stations',
    isBusy: false,
    checkedAt: null,
    activeTuNgay: '',
    activeDenNgay: '',
    currentDetailCode: ''
  };

  /* -------------------- Date Helpers -------------------- */

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function toInputDate(dateObj) {
    return dateObj.getFullYear() + '-' + pad2(dateObj.getMonth() + 1) + '-' + pad2(dateObj.getDate());
  }

  function inputToVnDate(inputVal) {
    if (!inputVal || !/^\d{4}-\d{2}-\d{2}$/.test(inputVal)) return '';
    var p = inputVal.split('-');
    return p[2] + '-' + p[1] + '-' + p[0];
  }

  function setDatePreset(daysOffset) {
    var today = new Date();
    var end = new Date(today.getTime());
    end.setDate(end.getDate() + daysOffset);
    $('#inputFromDate').val(toInputDate(today));
    $('#inputToDate').val(toInputDate(end));
  }

  function formatDateTimeVN(isoStr) {
    if (!isoStr) return 'Chưa tra cứu';
    var d = new Date(isoStr);
    if (isNaN(d.getTime())) return isoStr;
    return (
      pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()) +
      ' — ' +
      pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear()
    );
  }

  /* -------------------- Parsing Helpers -------------------- */

  function parseStationsText(rawText) {
    var cleaned = String(rawText || '').replace(/^\uFEFF/, '');
    var lines = cleaned.split(/\r?\n/);
    var list = [];
    var seen = {};

    $.each(lines, function (_, rawLine) {
      var line = $.trim(rawLine);
      if (!line || line.indexOf('#') === 0 || line.indexOf('//') === 0) return;

      var parts = line.split(/[\s,;\t]+/).filter(Boolean);
      var station = '';
      var customerCode = '';

      if (parts.length >= 2) {
        var codeIdx = -1;
        for (var i = 0; i < parts.length; i++) {
          if (/^(PB|PK|PC)[A-Z0-9]{11}$/i.test(parts[i])) {
            codeIdx = i;
            break;
          }
        }
        if (codeIdx === 0) {
          customerCode = parts[0].toUpperCase();
          station = parts.slice(1).join(' ');
        } else if (codeIdx > 0) {
          customerCode = parts[codeIdx].toUpperCase();
          station = parts.filter(function (_, idx) { return idx !== codeIdx; }).join(' ');
        } else {
          station = parts[0];
          customerCode = parts[1].toUpperCase();
        }
      } else if (parts.length === 1) {
        customerCode = parts[0].toUpperCase();
        station = customerCode;
      }

      if (!customerCode) return;
      var key = station + '|' + customerCode;
      if (seen[key]) return;
      seen[key] = true;

      var unitCode = /^(PB|PK|PC)[A-Z0-9]{4}/i.test(customerCode)
        ? customerCode.slice(0, 6).toUpperCase()
        : '';

      list.push({
        id: list.length + 1,
        station: station,
        customerCode: customerCode,
        unitCode: unitCode
      });
    });

    return list;
  }

  function getUniqueUnits() {
    var map = {};
    var units = [];
    $.each(state.stations, function (_, item) {
      if (item.unitCode && !map[item.unitCode]) {
        map[item.unitCode] = true;
        units.push(item.unitCode);
      }
    });
    return units;
  }

  function normalizeSpace(str) {
    return String(str || '').replace(/\s+/g, ' ').trim();
  }

  function parseEvnHtml(rawHtml) {
    var htmlStr = $.trim(String(rawHtml || ''));
    if (!htmlStr) {
      return {
        status: 'no_data',
        hasOutage: false,
        unit: '',
        message: 'Không có dữ liệu phản hồi từ EVNSPC',
        entries: [],
        rawText: ''
      };
    }

    var $doc = $('<div>').html(htmlStr);
    var plainText = normalizeSpace($doc.text());
    var lowerPlain = plainText.toLowerCase();

    var unit = '';
    $doc.find('p.ttl span, p.ttl').each(function () {
      var txt = normalizeSpace($(this).text());
      var m = txt.match(/Đơn vị\s*:\s*(.+)/i);
      if (m && !unit) {
        unit = normalizeSpace(m[1]);
      }
    });

    var entries = [];
    $doc.find('.entry').each(function () {
      var $entry = $(this);
      var area = normalizeSpace($entry.find('.where').text()).replace(/^KHU VỰC\s*:\s*/i, '').trim();
      var time = normalizeSpace($entry.find('.time').text()).replace(/^THỜI GIAN\s*:\s*/i, '').trim();
      var reason = normalizeSpace($entry.find('.cause').text())
        .replace(/^LÝ DO NGỪNG CUNG CẤP ĐIỆN\s*:\s*/i, '')
        .replace(/^LÝ DO\s*:\s*/i, '')
        .trim();

      entries.push({
        area: area,
        time: time,
        reason: reason,
        rawText: normalizeSpace($entry.text())
      });
    });

    if (entries.length > 0) {
      return {
        status: 'outage',
        hasOutage: true,
        unit: unit,
        message: 'Có ' + entries.length + ' lịch ngừng giảm cung cấp điện',
        entries: entries,
        rawText: plainText
      };
    }

    if (
      lowerPlain.indexOf('không có lịch ngừng giảm cung cấp điện') !== -1 ||
      lowerPlain.indexOf('không có dữ liệu') !== -1
    ) {
      var rangeNote = normalizeSpace($doc.find('p.time').text());
      return {
        status: 'normal',
        hasOutage: false,
        unit: unit,
        message: rangeNote
          ? 'Không có lịch cúp điện (' + rangeNote + ')'
          : 'Không có lịch ngừng giảm cung cấp điện',
        entries: [],
        rawText: plainText
      };
    }

    if (
      lowerPlain.indexOf('lịch ngừng') !== -1 ||
      lowerPlain.indexOf('khu vực') !== -1 ||
      lowerPlain.indexOf('thời gian') !== -1
    ) {
      return {
        status: 'outage',
        hasOutage: true,
        unit: unit,
        message: 'Có thông báo ngừng giảm cung cấp điện (xem chi tiết)',
        entries: [{ area: '', time: '', reason: plainText, rawText: plainText }],
        rawText: plainText
      };
    }

    return {
      status: 'unknown',
      hasOutage: false,
      unit: unit,
      message: plainText.slice(0, 180) || 'Phản hồi không xác định từ EVNSPC',
      entries: [],
      rawText: plainText
    };
  }

  /* -------------------- Station Loading -------------------- */

  function loadStationsThenFetchLive() {
    var customRaw = localStorage.getItem(STORAGE_STATIONS_KEY);
    if (customRaw && $.trim(customRaw)) {
      state.stations = parseStationsText(customRaw);
      renderAll();
      runLiveLookupAll();
      return;
    }

    $.ajax({
      url: 'dsmakhachhang.txt?_=' + Date.now(),
      method: 'GET',
      dataType: 'text',
      timeout: 5000
    })
      .done(function (txt) {
        var parsed = parseStationsText(txt);
        state.stations = parsed.length > 0 ? parsed : parseStationsText(DEFAULT_STATIONS_RAW);
      })
      .fail(function () {
        state.stations = parseStationsText(DEFAULT_STATIONS_RAW);
      })
      .always(function () {
        renderAll();
        runLiveLookupAll();
      });
  }

  /* -------------------- Live jQuery AJAX Lookup -------------------- */

  function getProxyBaseUrl() {
    var saved = $.trim(localStorage.getItem(STORAGE_PROXY_KEY) || '');
    return saved || $.trim(DEFAULT_PROXY_URL);
  }

  function buildRequestUrl(evnUrl) {
    var proxy = getProxyBaseUrl();
    if (!proxy) return evnUrl;
    return proxy + encodeURIComponent(evnUrl);
  }

  function fetchEvnViaJquery(paramsObj) {
    var query = $.param(paramsObj);
    var evnUrl = EVN_ENDPOINT + '?' + query;
    var finalUrl = buildRequestUrl(evnUrl);

    return $.ajax({
      url: finalUrl,
      method: 'GET',
      dataType: 'text',
      timeout: 15000
    });
  }

  function checkSingleCustomerLive(customerCode, tuNgay, denNgay) {
    var deferred = $.Deferred();
    state.resultsMap[customerCode] = $.extend({}, state.resultsMap[customerCode], {
      customerCode: customerCode,
      status: 'loading',
      hasOutage: false,
      message: 'Đang tra cứu EVNSPC...'
    });
    renderTable();

    fetchEvnViaJquery({
      tuNgay: tuNgay,
      denNgay: denNgay,
      maKH: customerCode,
      ChucNang: 'MaKhachHang'
    })
      .done(function (htmlResponse) {
        var parsed = parseEvnHtml(htmlResponse);
        parsed.customerCode = customerCode;
        parsed.tuNgay = tuNgay;
        parsed.denNgay = denNgay;
        parsed.checkedAt = new Date().toISOString();
        state.resultsMap[customerCode] = parsed;
        deferred.resolve({ ok: true, result: parsed });
      })
      .fail(function (jqXHR, textStatus) {
        var isLikelyCors = jqXHR.status === 0 && textStatus !== 'timeout';
        var errMsg = isLikelyCors
          ? 'Trình duyệt chặn CORS — hãy cấu hình Proxy trong Cài đặt'
          : 'Lỗi tra cứu (' + (jqXHR.status || textStatus) + ')';

        state.resultsMap[customerCode] = {
          customerCode: customerCode,
          tuNgay: tuNgay,
          denNgay: denNgay,
          checkedAt: new Date().toISOString(),
          status: 'error',
          hasOutage: false,
          unit: '',
          message: errMsg,
          entries: [],
          rawText: ''
        };
        deferred.resolve({ ok: false, corsBlocked: isLikelyCors });
      });

    return deferred.promise();
  }

  function checkUnitLive(unitCode, tuNgay, denNgay) {
    var deferred = $.Deferred();
    fetchEvnViaJquery({
      madvi: unitCode,
      tuNgay: tuNgay,
      denNgay: denNgay,
      ChucNang: 'MaDonVi'
    })
      .done(function (htmlResponse) {
        var parsed = parseEvnHtml(htmlResponse);
        parsed.unitCode = unitCode;
        parsed.tuNgay = tuNgay;
        parsed.denNgay = denNgay;
        parsed.checkedAt = new Date().toISOString();
        state.unitResults[unitCode] = parsed;
        deferred.resolve({ ok: true });
      })
      .fail(function (jqXHR, textStatus) {
        var isLikelyCors = jqXHR.status === 0 && textStatus !== 'timeout';
        state.unitResults[unitCode] = {
          unitCode: unitCode,
          tuNgay: tuNgay,
          denNgay: denNgay,
          checkedAt: new Date().toISOString(),
          status: 'error',
          hasOutage: false,
          unit: '',
          message: isLikelyCors
            ? 'Trình duyệt chặn CORS — hãy cấu hình Proxy trong Cài đặt'
            : 'Lỗi tra cứu (' + (jqXHR.status || textStatus) + ')',
          entries: [],
          rawText: ''
        };
        deferred.resolve({ ok: false, corsBlocked: isLikelyCors });
      });

    return deferred.promise();
  }

  function runUnitLookupOnly() {
    var tuNgay = inputToVnDate($('#inputFromDate').val());
    var denNgay = inputToVnDate($('#inputToDate').val());
    var units = getUniqueUnits();
    if (!tuNgay || !denNgay || units.length === 0) return;

    var tasks = $.map(units, function (uCode) {
      return checkUnitLive(uCode, tuNgay, denNgay);
    });

    $.when.apply($, tasks).always(function () {
      renderKpis();
      renderUnitTab();
      showToast('Đã cập nhật lịch cúp điện theo đơn vị.');
    });
  }

  function runLiveLookupAll() {
    if (state.isBusy) return;
    if (state.stations.length === 0) {
      showToast('Chưa có mã khách hàng nào trong danh sách.');
      return;
    }

    var tuNgay = inputToVnDate($('#inputFromDate').val());
    var denNgay = inputToVnDate($('#inputToDate').val());
    if (!tuNgay || !denNgay) {
      showToast('Vui lòng chọn đầy đủ Từ ngày và Đến ngày.');
      return;
    }

    state.isBusy = true;
    state.activeTuNgay = tuNgay;
    state.activeDenNgay = denNgay;
    updateDateRangeDisplay();

    $('#corsBanner').addClass('hidden');
    $('#btnLiveLookup').prop('disabled', true);
    $('#btnLiveLookup .icon-spin-target').addClass('spinning');
    $('#btnLiveLabel').text('Đang tra cứu...');
    $('#lastCheckedText').text('Đang lấy trạng thái mới nhất...');
    $('#progressWrap').removeClass('hidden');
    updateProgress(0, state.stations.length);

    var total = state.stations.length;
    var doneCount = 0;
    var corsFailures = 0;
    var nextIdx = 0;
    var concurrency = 5;

    function runWorker() {
      var d = $.Deferred();
      function step() {
        if (nextIdx >= total) {
          d.resolve();
          return;
        }
        var item = state.stations[nextIdx++];
        checkSingleCustomerLive(item.customerCode, tuNgay, denNgay).always(function (res) {
          doneCount++;
          if (res && res.corsBlocked) corsFailures++;
          updateProgress(doneCount, total);
          renderKpis();
          renderTable();
          step();
        });
      }
      step();
      return d.promise();
    }

    // Probe first station to detect CORS immediately instead of spamming 24 blocked requests
    var firstItem = state.stations[0];
    nextIdx = 1;
    checkSingleCustomerLive(firstItem.customerCode, tuNgay, denNgay).always(function (firstRes) {
      doneCount = 1;
      if (firstRes && firstRes.corsBlocked) {
        $.each(state.stations, function (_, item) {
          state.resultsMap[item.customerCode] = {
            customerCode: item.customerCode,
            tuNgay: tuNgay,
            denNgay: denNgay,
            checkedAt: new Date().toISOString(),
            status: 'error',
            hasOutage: false,
            unit: '',
            message: 'Trình duyệt chặn CORS — hãy cấu hình Proxy trong Cài đặt',
            entries: [],
            rawText: ''
          };
        });
        $('#corsBanner').removeClass('hidden');
        $('#lastCheckedText').text('Chưa thể lấy dữ liệu (bị chặn CORS)');
        finishLiveLookup(false);
        return;
      }

      updateProgress(doneCount, total);
      renderKpis();
      renderTable();

      var workers = [];
      for (var w = 0; w < Math.min(concurrency, total - 1); w++) {
        workers.push(runWorker());
      }

      var units = getUniqueUnits();
      $.each(units, function (_, uCode) {
        workers.push(checkUnitLive(uCode, tuNgay, denNgay));
      });

      $.when.apply($, workers).always(function () {
        state.checkedAt = new Date().toISOString();
        $('#dataSourceBadge').addClass('source-live').text('Tra cứu trực tiếp (Live)');
        $('#lastCheckedText').text('Cập nhật: ' + formatDateTimeVN(state.checkedAt));
        finishLiveLookup(true);
        if (corsFailures > 0) {
          $('#corsBanner').removeClass('hidden');
        } else {
          showToast('Đã tra cứu mới nhất cho ' + total + ' trạm từ EVNSPC.');
        }
      });
    });
  }

  function finishLiveLookup(success) {
    state.isBusy = false;
    $('#btnLiveLookup').prop('disabled', false);
    $('#btnLiveLookup .icon-spin-target').removeClass('spinning');
    $('#btnLiveLabel').text('Tra cứu trực tiếp');
    setTimeout(function () {
      $('#progressWrap').addClass('hidden');
    }, success ? 600 : 150);
    renderAll();
  }

  function updateProgress(done, total) {
    var pct = total > 0 ? Math.round((done / total) * 100) : 0;
    $('#progressLabel').text('Đang tra cứu trực tiếp EVNSPC: ' + done + ' / ' + total + ' trạm...');
    $('#progressPercent').text(pct + '%');
    $('#progressFill').css('width', pct + '%');
  }

  /* -------------------- Rendering -------------------- */

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getRowStatusInfo(res) {
    if (!res) {
      return { key: 'pending', label: 'Chưa tra cứu', rank: 2 };
    }
    if (res.status === 'loading') {
      return { key: 'loading', label: 'Đang tra cứu...', rank: 1 };
    }
    if (res.hasOutage || res.status === 'outage') {
      return { key: 'outage', label: 'Có lịch cúp điện', rank: 0 };
    }
    if (res.status === 'normal') {
      return { key: 'normal', label: 'Bình thường', rank: 3 };
    }
    if (res.status === 'error') {
      return { key: 'error', label: 'Lỗi tra cứu', rank: 2 };
    }
    return { key: 'unknown', label: 'Không rõ', rank: 2 };
  }

  function updateDateRangeDisplay() {
    var from = state.activeTuNgay || inputToVnDate($('#inputFromDate').val()) || '—';
    var to = state.activeDenNgay || inputToVnDate($('#inputToDate').val()) || '—';
    $('#activeDateRangeText').text(from + ' → ' + to);
  }

  function renderKpis() {
    var total = state.stations.length;
    var outage = 0;
    var normal = 0;

    $.each(state.stations, function (_, item) {
      var info = getRowStatusInfo(state.resultsMap[item.customerCode]);
      if (info.key === 'outage') outage++;
      else if (info.key === 'normal') normal++;
    });

    var unitOutageTotal = 0;
    var unitNames = [];
    $.each(getUniqueUnits(), function (_, uCode) {
      var uRes = state.unitResults[uCode];
      if (uRes && Array.isArray(uRes.entries)) {
        unitOutageTotal += uRes.entries.length;
      }
      if (uRes && uRes.unit) {
        unitNames.push(uRes.unit);
      } else {
        unitNames.push(uCode);
      }
    });

    $('#kpiTotal').text(total);
    $('#kpiOutage').text(outage);
    $('#kpiNormal').text(normal);
    $('#kpiUnitOutages').text(unitOutageTotal);

    $('#tabStationsBadge').text(total);
    $('#tabUnitBadge').text(unitOutageTotal);

    var units = getUniqueUnits();
    $('#kpiUnitsMeta').text(
      units.length ? 'Mã ĐV: ' + units.join(', ') : 'Danh sách trạm'
    );
    $('#kpiUnitNameMeta').text(
      unitNames.length ? unitNames.join(', ') : 'Chưa có dữ liệu đơn vị'
    );

    if (outage > 0) {
      $('.kpi-outage').addClass('has-alert');
      $('#kpiOutageMeta').text('CẢNH BÁO: Có ' + outage + ' trạm có lịch cúp điện!');
    } else {
      $('.kpi-outage').removeClass('has-alert');
      $('#kpiOutageMeta').text('Hiện chưa có trạm nào có lịch cúp điện');
    }
  }

  function getFilteredSortedStations() {
    var q = $.trim(state.searchQuery).toLowerCase();

    var filtered = $.grep(state.stations, function (item) {
      var res = state.resultsMap[item.customerCode];
      var info = getRowStatusInfo(res);

      if (state.filterStatus === 'outage' && info.key !== 'outage') return false;
      if (state.filterStatus === 'normal' && info.key !== 'normal') return false;
      if (
        state.filterStatus === 'error' &&
        info.key !== 'error' &&
        info.key !== 'pending' &&
        info.key !== 'unknown'
      ) {
        return false;
      }

      if (q) {
        var haystack = [
          item.station,
          item.customerCode,
          item.unitCode,
          res ? res.message : '',
          res ? res.unit : '',
          res ? res.rawText : ''
        ]
          .join(' ')
          .toLowerCase();
        if (haystack.indexOf(q) === -1) return false;
      }

      return true;
    });

    filtered.sort(function (a, b) {
      var dir = state.sortDir === 'asc' ? 1 : -1;
      if (state.sortBy === 'status') {
        var ra = getRowStatusInfo(state.resultsMap[a.customerCode]).rank;
        var rb = getRowStatusInfo(state.resultsMap[b.customerCode]).rank;
        if (ra !== rb) return (ra - rb) * dir;
        return a.station.localeCompare(b.station, 'vi');
      }
      if (state.sortBy === 'customerCode') {
        return a.customerCode.localeCompare(b.customerCode) * dir;
      }
      return a.station.localeCompare(b.station, 'vi') * dir;
    });

    return filtered;
  }

  function renderTable() {
    var rows = getFilteredSortedStations();
    var $tbody = $('#stationsTableBody');

    $('.data-table thead th.sortable .sort-ind').text('');
    $('.data-table thead th[data-sort="' + state.sortBy + '"] .sort-ind').text(
      state.sortDir === 'asc' ? '▲' : '▼'
    );

    if (rows.length === 0) {
      $tbody.html(
        '<tr><td colspan="7" class="empty-cell">Không tìm thấy trạm nào phù hợp với bộ lọc hiện tại.</td></tr>'
      );
      $('#tableCountInfo').text('Hiển thị 0 / ' + state.stations.length + ' trạm');
      return;
    }

    var htmlParts = [];
    $.each(rows, function (idx, item) {
      var res = state.resultsMap[item.customerCode];
      var info = getRowStatusInfo(res);
      var rowCls = info.key === 'outage' ? 'row-outage' : '';

      var timeHtml = '<span class="muted-dash">—</span>';
      var detailHtml = '<span class="note-normal">Đang chờ tra cứu...</span>';

      if (info.key === 'outage' && res && res.entries && res.entries.length > 0) {
        var tBlocks = [];
        var dBlocks = [];
        $.each(res.entries, function (_, entry) {
          tBlocks.push(
            '<div class="outage-entry-item"><span class="time-pill">' +
              escapeHtml(entry.time || 'Xem chi tiết') +
              '</span></div>'
          );
          var areaPart = entry.area
            ? '<div class="area-text">' + escapeHtml(entry.area) + '</div>'
            : '';
          var reasonPart = entry.reason
            ? '<div class="reason-text">' + escapeHtml(entry.reason) + '</div>'
            : '';
          dBlocks.push('<div class="outage-entry-item">' + areaPart + reasonPart + '</div>');
        });
        timeHtml = tBlocks.join('');
        detailHtml = dBlocks.join('');
      } else if (res) {
        detailHtml = '<span class="note-normal">' + escapeHtml(res.message || '') + '</span>';
      }

      htmlParts.push(
        '<tr class="' + rowCls + '" data-code="' + escapeHtml(item.customerCode) + '">' +
          '<td class="col-idx">' + (idx + 1) + '</td>' +
          '<td><div class="station-name">' + escapeHtml(item.station) + '</div></td>' +
          '<td><span class="customer-code">' + escapeHtml(item.customerCode) + '</span></td>' +
          '<td>' +
            '<span class="status-badge status-' + info.key + '">' +
              '<span class="status-dot"></span>' +
              escapeHtml(info.label) +
            '</span>' +
          '</td>' +
          '<td>' + timeHtml + '</td>' +
          '<td>' + detailHtml + '</td>' +
          '<td class="col-actions">' +
            '<div class="row-actions">' +
              '<button type="button" class="btn btn-sm btn-ghost btn-view-detail" data-code="' + escapeHtml(item.customerCode) + '">Chi tiết</button>' +
              '<button type="button" class="btn btn-sm btn-ghost btn-check-one" title="Tra cứu lại trạm này" data-code="' + escapeHtml(item.customerCode) + '">↻</button>' +
            '</div>' +
          '</td>' +
        '</tr>'
      );
    });

    $tbody.html(htmlParts.join(''));
    $('#tableCountInfo').text('Hiển thị ' + rows.length + ' / ' + state.stations.length + ' trạm');
  }

  function renderUnitTab() {
    var units = getUniqueUnits();
    var $container = $('#unitScheduleContainer');

    if (units.length === 0) {
      $container.html('<div class="empty-state">Không tìm thấy mã đơn vị điện lực từ danh sách mã khách hàng.</div>');
      return;
    }

    var blocks = [];
    $.each(units, function (_, uCode) {
      var uRes = state.unitResults[uCode];
      var unitName = uRes && uRes.unit ? uRes.unit : 'Đơn vị ' + uCode;
      var entries = uRes && Array.isArray(uRes.entries) ? uRes.entries : [];
      var badgeCls =
        !uRes || uRes.status === 'error'
          ? 'status-error'
          : entries.length > 0
            ? 'status-outage'
            : 'status-normal';
      var badgeLabel =
        !uRes
          ? 'Chưa tra cứu'
          : uRes.status === 'error'
            ? 'Lỗi tra cứu'
            : entries.length > 0
              ? entries.length + ' lịch cúp điện'
              : 'Không có lịch cúp điện';

      var bodyHtml = '';
      if (!uRes) {
        bodyHtml = '<div class="empty-state">Đang chờ tra cứu lịch đơn vị ' + escapeHtml(uCode) + '...</div>';
      } else if (uRes.status === 'error') {
        bodyHtml = '<div class="empty-state">' + escapeHtml(uRes.message) + '</div>';
      } else if (entries.length === 0) {
        bodyHtml = '<div class="unit-empty">✓ ' + escapeHtml(uRes.message || 'Không có lịch ngừng giảm cung cấp điện trong khoảng thời gian này.') + '</div>';
      } else {
        var entryCards = [];
        $.each(entries, function (i, e) {
          entryCards.push(
            '<div class="unit-entry-card">' +
              '<p><strong>#' + (i + 1) + ' • Thời gian:</strong> ' + escapeHtml(e.time || '—') + '</p>' +
              '<p><strong>Khu vực:</strong> ' + escapeHtml(e.area || '—') + '</p>' +
              '<p><strong>Lý do:</strong> ' + escapeHtml(e.reason || '—') + '</p>' +
            '</div>'
          );
        });
        bodyHtml = '<div class="unit-entries">' + entryCards.join('') + '</div>';
      }

      blocks.push(
        '<div class="unit-block">' +
          '<div class="unit-block-head">' +
            '<div class="unit-block-title">' +
              '<span class="customer-code">' + escapeHtml(uCode) + '</span>' +
              '<span>' + escapeHtml(unitName) + '</span>' +
            '</div>' +
            '<span class="status-badge ' + badgeCls + '">' +
              '<span class="status-dot"></span>' +
              escapeHtml(badgeLabel) +
            '</span>' +
          '</div>' +
          bodyHtml +
        '</div>'
      );
    });

    $container.html(blocks.join(''));
  }

  function renderAll() {
    renderKpis();
    renderTable();
    renderUnitTab();
  }

  /* -------------------- Modals & Export -------------------- */

  function openDetailModal(customerCode) {
    var stationItem = $.grep(state.stations, function (s) {
      return s.customerCode === customerCode;
    })[0];
    var res = state.resultsMap[customerCode];
    var info = getRowStatusInfo(res);
    state.currentDetailCode = customerCode;

    $('#detailModalTitle').text(
      (stationItem ? stationItem.station + ' — ' : '') + customerCode
    );
    $('#detailModalSub').text(
      res && res.tuNgay ? 'Khoảng tra cứu: ' + res.tuNgay + ' đến ' + res.denNgay : 'Thông tin chi tiết từ EVNSPC'
    );

    var entriesHtml = '';
    if (res && res.entries && res.entries.length > 0) {
      entriesHtml = '<h4>Lịch ngừng giảm cung cấp điện (' + res.entries.length + ')</h4>';
      $.each(res.entries, function (i, e) {
        entriesHtml +=
          '<div class="unit-entry-card" style="margin-bottom:10px">' +
            '<p><strong>Lịch #' + (i + 1) + ':</strong> ' + escapeHtml(e.time || '—') + '</p>' +
            '<p><strong>Khu vực:</strong> ' + escapeHtml(e.area || '—') + '</p>' +
            '<p><strong>Lý do:</strong> ' + escapeHtml(e.reason || '—') + '</p>' +
          '</div>';
      });
    }

    var body =
      '<dl class="detail-kv">' +
        '<dt>Mã trạm</dt><dd>' + escapeHtml(stationItem ? stationItem.station : '—') + '</dd>' +
        '<dt>Mã khách hàng</dt><dd><code>' + escapeHtml(customerCode) + '</code></dd>' +
        '<dt>Mã đơn vị</dt><dd>' + escapeHtml(stationItem ? stationItem.unitCode : '—') + (res && res.unit ? ' (' + escapeHtml(res.unit) + ')' : '') + '</dd>' +
        '<dt>Trạng thái</dt><dd><span class="status-badge status-' + info.key + '"><span class="status-dot"></span>' + escapeHtml(info.label) + '</span></dd>' +
        '<dt>Cập nhật lúc</dt><dd>' + escapeHtml(formatDateTimeVN(res ? res.checkedAt : state.checkedAt)) + '</dd>' +
      '</dl>' +
      entriesHtml +
      '<div style="margin-top:12px">' +
        '<div style="font-size:0.8rem;font-weight:700;color:#64748b;margin-bottom:6px;text-transform:uppercase">Nguyên văn phản hồi EVNSPC</div>' +
        '<div class="raw-box">' + escapeHtml(res && res.rawText ? res.rawText : (res ? res.message : 'Chưa có dữ liệu')) + '</div>' +
      '</div>';

    $('#detailModalBody').html(body);
    $('#detailModal').removeClass('hidden');
  }

  function exportCsv() {
    var rows = getFilteredSortedStations();
    if (rows.length === 0) {
      showToast('Không có dữ liệu để xuất CSV.');
      return;
    }

    function csvCell(val) {
      var s = String(val == null ? '' : val).replace(/"/g, '""');
      return '"' + s + '"';
    }

    var lines = [
      ['STT', 'Mã Trạm', 'Mã Khách Hàng', 'Mã Đơn Vị', 'Trạng Thái', 'Thời Gian Cúp Điện', 'Khu Vực', 'Lý Do / Ghi Chú', 'Khoảng Ngày']
        .map(csvCell)
        .join(',')
    ];

    $.each(rows, function (i, item) {
      var res = state.resultsMap[item.customerCode];
      var info = getRowStatusInfo(res);
      var rangeStr = (state.activeTuNgay || '') + ' - ' + (state.activeDenNgay || '');

      if (res && res.entries && res.entries.length > 0) {
        $.each(res.entries, function (_, e) {
          lines.push(
            [i + 1, item.station, item.customerCode, item.unitCode, info.label, e.time, e.area, e.reason, rangeStr]
              .map(csvCell)
              .join(',')
          );
        });
      } else {
        lines.push(
          [i + 1, item.station, item.customerCode, item.unitCode, info.label, '', '', res ? res.message : '', rangeStr]
            .map(csvCell)
            .join(',')
        );
      }
    });

    var blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'lich-cup-dien-evnspc-' + (state.activeTuNgay || 'export') + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Đã xuất file CSV (' + rows.length + ' trạm).');
  }

  function downloadStationsTxt(text) {
    var blob = new Blob([text], { type: 'text/plain;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'dsmakhachhang.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  var toastTimer = null;
  function showToast(msg) {
    var $t = $('#toast');
    $t.text(msg).removeClass('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      $t.addClass('hidden');
    }, 3200);
  }

  function setStatusFilter(filterVal) {
    state.filterStatus = filterVal;
    $('.pill-btn').removeClass('active');
    $('.pill-btn[data-filter="' + filterVal + '"]').addClass('active');

    $('.kpi-card[data-filter]').removeClass('active-kpi');
    $('.kpi-card[data-filter="' + filterVal + '"]').addClass('active-kpi');
    switchTab('stations');
    renderTable();
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    $('.tab-btn').removeClass('active');
    $('.tab-btn[data-tab="' + tabName + '"]').addClass('active');
    if (tabName === 'stations') {
      $('#tabStations').removeClass('hidden');
      $('#tabUnit').addClass('hidden');
    } else {
      $('#tabStations').addClass('hidden');
      $('#tabUnit').removeClass('hidden');
    }
  }

  /* -------------------- Event Binding (jQuery) -------------------- */

  $(function () {
    setDatePreset(4); // Default 5 ngày theo chuẩn EVNSPC
    updateDateRangeDisplay();
    loadStationsThenFetchLive();

    // Quick date presets -> auto re-fetch
    $('.chip-btn').on('click', function () {
      var days = Number($(this).data('days'));
      $('.chip-btn').removeClass('active');
      $(this).addClass('active');
      setDatePreset(days);
      updateDateRangeDisplay();
      runLiveLookupAll();
    });

    $('#inputFromDate, #inputToDate').on('change', function () {
      $('.chip-btn').removeClass('active');
      updateDateRangeDisplay();
    });

    // Search
    $('#inputSearch').on('input', function () {
      state.searchQuery = $(this).val();
      renderTable();
    });

    // Status Filter Pills & KPI Cards
    $('.pill-btn').on('click', function () {
      setStatusFilter($(this).data('filter'));
    });

    $('.kpi-card[data-filter]').on('click', function () {
      setStatusFilter($(this).data('filter'));
    });

    $('#kpiUnitCard').on('click', function () {
      switchTab('unit');
    });

    // Tabs
    $('.tab-btn').on('click', function () {
      switchTab($(this).data('tab'));
    });

    // Sortable columns
    $('.data-table thead th.sortable').on('click', function () {
      var field = $(this).data('sort');
      if (state.sortBy === field) {
        state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        state.sortBy = field;
        state.sortDir = 'asc';
      }
      renderTable();
    });

    // Table delegated row actions
    $('#stationsTableBody').on('click', '.btn-view-detail', function () {
      openDetailModal($(this).data('code'));
    });

    $('#stationsTableBody').on('click', '.btn-check-one', function () {
      var code = $(this).data('code');
      var tuNgay = inputToVnDate($('#inputFromDate').val());
      var denNgay = inputToVnDate($('#inputToDate').val());

      checkSingleCustomerLive(code, tuNgay, denNgay).always(function (res) {
        if (res && res.corsBlocked) {
          $('#corsBanner').removeClass('hidden');
          showToast('Trình duyệt chặn CORS — hãy cấu hình Proxy trong Cài đặt.');
        } else {
          showToast('Đã tra cứu lại mã ' + code);
        }
        renderKpis();
        renderTable();
      });
    });

    // Live Lookup All & Unit Refresh
    $('#btnLiveLookup').on('click', runLiveLookupAll);
    $('#btnRefreshUnits').on('click', runUnitLookupOnly);

    // Export CSV
    $('#btnExportCsv').on('click', exportCsv);

    // Copy customer code in detail modal
    $('#btnCopyCode').on('click', function () {
      var code = state.currentDetailCode;
      if (!code) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).then(function () {
          showToast('Đã sao chép: ' + code);
        });
      } else {
        showToast('Mã KH: ' + code);
      }
    });

    // Manage Stations Modal
    $('#btnManageStations').on('click', function () {
      var text = $.map(state.stations, function (s) {
        return s.station + ' ' + s.customerCode;
      }).join('\n');
      $('#stationsTextarea').val(text);
      $('#editorError').text('');
      $('#editorLineCount').text(state.stations.length + ' trạm hợp lệ');
      $('#stationsModal').removeClass('hidden');
    });

    $('#stationsTextarea').on('input', function () {
      var parsed = parseStationsText($(this).val());
      $('#editorLineCount').text(parsed.length + ' trạm hợp lệ');
      $('#editorError').text('');
    });

    $('#btnSaveStations').on('click', function () {
      var raw = $('#stationsTextarea').val();
      var parsed = parseStationsText(raw);
      if (parsed.length === 0) {
        $('#editorError').text('Vui lòng nhập ít nhất 1 mã khách hàng hợp lệ.');
        return;
      }
      var normalizedText = $.map(parsed, function (s) {
        return s.station + ' ' + s.customerCode;
      }).join('\n');
      localStorage.setItem(STORAGE_STATIONS_KEY, normalizedText);
      state.stations = parsed;
      $('#stationsModal').addClass('hidden');
      renderAll();
      runLiveLookupAll();
    });

    $('#btnResetStations').on('click', function () {
      localStorage.removeItem(STORAGE_STATIONS_KEY);
      $('#stationsTextarea').val(DEFAULT_STATIONS_RAW);
      var parsed = parseStationsText(DEFAULT_STATIONS_RAW);
      $('#editorLineCount').text(parsed.length + ' trạm hợp lệ');
      showToast('Đã khôi phục danh sách mặc định 24 trạm.');
    });

    $('#btnDownloadTxt').on('click', function () {
      var parsed = parseStationsText($('#stationsTextarea').val());
      var normalizedText = $.map(parsed, function (s) {
        return s.station + ' ' + s.customerCode;
      }).join('\r\n');
      downloadStationsTxt(normalizedText);
      showToast('Đã tải file dsmakhachhang.txt');
    });

    // Settings Proxy Modal
    function openSettingsModal() {
      $('#inputProxyUrl').val(getProxyBaseUrl());
      $('#settingsModal').removeClass('hidden');
    }

    $('#btnSettings, #btnOpenSettingsFromBanner').on('click', openSettingsModal);

    $('#btnDismissCorsBanner').on('click', function () {
      $('#corsBanner').addClass('hidden');
    });

    $('#btnSaveProxy').on('click', function () {
      var val = $.trim($('#inputProxyUrl').val());
      localStorage.setItem(STORAGE_PROXY_KEY, val);
      $('#settingsModal').addClass('hidden');
      $('#corsBanner').addClass('hidden');
      showToast(val ? 'Đã lưu URL Proxy — đang tra cứu lại...' : 'Đã lưu (chế độ gọi trực tiếp).');
      runLiveLookupAll();
    });

    $('#btnClearProxy').on('click', function () {
      $('#inputProxyUrl').val('');
      localStorage.removeItem(STORAGE_PROXY_KEY);
      showToast('Đã xóa URL Proxy.');
    });

    // Close modals
    $('[data-close-modal]').on('click', function () {
      var targetId = $(this).data('close-modal');
      $('#' + targetId).addClass('hidden');
    });

    $('.modal-backdrop').on('click', function (e) {
      if (e.target === this) {
        $(this).addClass('hidden');
      }
    });

    $(document).on('keydown', function (e) {
      if (e.key === 'Escape') {
        $('.modal-backdrop').addClass('hidden');
      }
    });
  });
})(jQuery);
