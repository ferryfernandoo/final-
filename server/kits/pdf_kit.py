#!/usr/bin/env python3
"""
pdf_kit.py — Mesin Pembuat Dokumen PDF Profesional Siap Cetak dari JSON Spec
Mendukung 2 engine otomatis:
  1. Jika LibreOffice terpasang: konversi deterministik via word_kit.py -> LibreOffice Headless.
  2. Native ReportLab Engine (ZERO LibreOffice dependency — berjalan 100% instan di Windows/Linux/macOS!):
     Merender cover modern, heading berjenjang, kartu KPI, callout box, tabel zebra-striped,
     daftar bullet/bernomor, blok kode, dan footer nomor halaman langsung dari spec.json!

Cara pakai (CLI):
  python pdf_kit.py spec.json output.pdf
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from xml.sax.saxutils import escape as xml_escape

sys.path.insert(0, str(Path(__file__).resolve().parent))

THEMES = {
    "navy":   {"primary": "#1F3A5F", "accent": "#2E75B6", "callout": "#EEF4FB", "zebra": "#F4F7FA", "border": "#D0D7DE"},
    "green":  {"primary": "#1B5E4A", "accent": "#3E9B7A", "callout": "#EDF7F3", "zebra": "#F3F9F6", "border": "#CDE2D9"},
    "maroon": {"primary": "#7A1F2B", "accent": "#B5485D", "callout": "#FBEFF1", "zebra": "#FAF3F4", "border": "#E8C6CC"},
    "tech":   {"primary": "#22223B", "accent": "#4361EE", "callout": "#EEF0FD", "zebra": "#F4F5FB", "border": "#CFD5F5"},
    "warm":   {"primary": "#7A3E1D", "accent": "#D97B29", "callout": "#FDF3EA", "zebra": "#FBF6F1", "border": "#EDD3BC"},
    "mono":   {"primary": "#111111", "accent": "#555555", "callout": "#F2F2F2", "zebra": "#F6F6F6", "border": "#D4D4D4"},
}


def _safe_text(val) -> str:
    return xml_escape(str(val if val is not None else "")).replace("\n", "<br/>")


def _build_with_reportlab(spec: dict, out_pdf_path: str) -> str:
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_CENTER, TA_JUSTIFY, TA_LEFT, TA_RIGHT
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import cm
    from reportlab.platypus import (
        HRFlowable,
        PageBreak,
        Paragraph,
        Preformatted,
        SimpleDocTemplate,
        Spacer,
        Table,
        TableStyle,
    )

    theme_name = str(spec.get("theme", "navy")).lower()
    theme = THEMES.get(theme_name, THEMES["navy"])
    c_primary = colors.HexColor(theme["primary"])
    c_accent = colors.HexColor(theme["accent"])
    c_callout = colors.HexColor(theme["callout"])
    c_zebra = colors.HexColor(theme["zebra"])
    c_border = colors.HexColor(theme["border"])
    c_text = colors.HexColor("#1E293B")
    c_muted = colors.HexColor("#64748B")

    os.makedirs(os.path.dirname(os.path.abspath(out_pdf_path)), exist_ok=True)

    doc = SimpleDocTemplate(
        out_pdf_path,
        pagesize=A4,
        leftMargin=2.1 * cm,
        rightMargin=2.1 * cm,
        topMargin=2.1 * cm,
        bottomMargin=2.1 * cm,
        title=str((spec.get("cover") or {}).get("title") or spec.get("title") or "Dokumen PDF"),
        author="DeeperNova AI",
    )

    base = getSampleStyleSheet()
    s_kicker = ParagraphStyle(
        "DPNKicker", parent=base["Normal"], fontName="Helvetica-Bold", fontSize=9.5,
        textColor=c_accent, spaceAfter=6, leading=13
    )
    s_cover_title = ParagraphStyle(
        "DPNCoverTitle", parent=base["Title"], fontName="Helvetica-Bold", fontSize=24,
        textColor=colors.white, alignment=TA_LEFT, leading=30, spaceAfter=8
    )
    s_cover_sub = ParagraphStyle(
        "DPNCoverSub", parent=base["Normal"], fontName="Helvetica", fontSize=12,
        textColor=colors.HexColor("#E2E8F0"), alignment=TA_LEFT, leading=17, spaceAfter=10
    )
    s_cover_meta = ParagraphStyle(
        "DPNCoverMeta", parent=base["Normal"], fontName="Helvetica", fontSize=9.5,
        textColor=colors.HexColor("#CBD5E1"), alignment=TA_LEFT, leading=14
    )
    s_h1 = ParagraphStyle(
        "DPNH1", parent=base["Heading1"], fontName="Helvetica-Bold", fontSize=15.5,
        textColor=c_primary, spaceBefore=14, spaceAfter=6, leading=20
    )
    s_h2 = ParagraphStyle(
        "DPNH2", parent=base["Heading2"], fontName="Helvetica-Bold", fontSize=12.5,
        textColor=c_accent, spaceBefore=10, spaceAfter=4, leading=16
    )
    s_h3 = ParagraphStyle(
        "DPNH3", parent=base["Heading3"], fontName="Helvetica-Bold", fontSize=11,
        textColor=c_text, spaceBefore=8, spaceAfter=3, leading=15
    )
    s_body = ParagraphStyle(
        "DPNBody", parent=base["Normal"], fontName="Helvetica", fontSize=10.5,
        textColor=c_text, alignment=TA_JUSTIFY, leading=15.5, spaceAfter=6
    )
    s_bullet = ParagraphStyle(
        "DPNBullet", parent=s_body, leftIndent=14, firstLineIndent=-10, spaceAfter=4, alignment=TA_LEFT
    )
    s_cell = ParagraphStyle(
        "DPNCell", parent=base["Normal"], fontName="Helvetica", fontSize=9.3,
        textColor=c_text, leading=13
    )
    s_cell_head = ParagraphStyle(
        "DPNCellHead", parent=base["Normal"], fontName="Helvetica-Bold", fontSize=9.5,
        textColor=colors.white, leading=13
    )
    s_code = ParagraphStyle(
        "DPNCode", parent=base["Code"], fontName="Courier", fontSize=8.5,
        textColor=colors.HexColor("#0F172A"), backColor=colors.HexColor("#F1F5F9"),
        leading=12, leftIndent=8, rightIndent=8, spaceBefore=4, spaceAfter=8
    )

    story = []
    avail_w = A4[0] - 4.2 * cm

    # Optional Modern Cover Header Card
    cover = spec.get("cover")
    if isinstance(cover, dict):
        cover_rows = []
        if cover.get("label"):
            cover_rows.append([Paragraph(f"<font color='#FDBA74'><b>{_safe_text(cover['label']).upper()}</b></font>", s_kicker)])
        if cover.get("title"):
            cover_rows.append([Paragraph(_safe_text(cover["title"]), s_cover_title)])
        if cover.get("subtitle"):
            cover_rows.append([Paragraph(_safe_text(cover["subtitle"]), s_cover_sub)])
        lines = cover.get("lines") or []
        if isinstance(lines, list) and lines:
            meta_txt = "  •  ".join(_safe_text(ln) for ln in lines if str(ln).strip())
            cover_rows.append([Paragraph(meta_txt, s_cover_meta)])
        if cover_rows:
            banner = Table(cover_rows, colWidths=[avail_w])
            banner.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, -1), c_primary),
                ("LEFTPADDING", (0, 0), (-1, -1), 18),
                ("RIGHTPADDING", (0, 0), (-1, -1), 18),
                ("TOPPADDING", (0, 0), (0, 0), 18),
                ("BOTTOMPADDING", (0, -1), (-1, -1), 18),
                ("TOPPADDING", (0, 1), (-1, -1), 2),
                ("BOTTOMPADDING", (0, 0), (-1, -2), 2),
                ("LINEBELOW", (0, -1), (-1, -1), 3, c_accent),
            ]))
            story.append(banner)
            story.append(Spacer(1, 14))

    blocks = spec.get("blocks") or []
    for blk in blocks:
        if not isinstance(blk, dict):
            continue
        t = str(blk.get("t") or blk.get("type") or "p").lower()

        if t == "title":
            story.append(Paragraph(_safe_text(blk.get("text", "")), s_h1))
            story.append(HRFlowable(width="100%", thickness=1.5, color=c_accent, spaceAfter=8))
        elif t in ("h1", "sectionhead"):
            story.append(Paragraph(_safe_text(blk.get("text", "")), s_h1))
            story.append(HRFlowable(width="100%", thickness=0.7, color=c_border, spaceAfter=6))
        elif t == "h2":
            story.append(Paragraph(_safe_text(blk.get("text", "")), s_h2))
        elif t == "h3":
            story.append(Paragraph(_safe_text(blk.get("text", "")), s_h3))
        elif t == "p":
            txt = str(blk.get("text", "")).strip()
            if txt:
                story.append(Paragraph(_safe_text(txt), s_body))
        elif t == "bullets":
            for item in (blk.get("items") or []):
                story.append(Paragraph(f"•  {_safe_text(item)}", s_bullet))
            story.append(Spacer(1, 4))
        elif t == "numbers":
            for idx, item in enumerate(blk.get("items") or [], start=1):
                story.append(Paragraph(f"<b>{idx}.</b>  {_safe_text(item)}", s_bullet))
            story.append(Spacer(1, 4))
        elif t == "kpi_row":
            cards = blk.get("cards") or []
            if cards:
                col_w = avail_w / len(cards)
                row_cells = []
                for card in cards:
                    lbl = _safe_text(card.get("label", ""))
                    val = _safe_text(card.get("value", ""))
                    sub = _safe_text(card.get("sub", ""))
                    html = (
                        f"<font size='8' color='{theme['accent']}'><b>{lbl.upper()}</b></font><br/>"
                        f"<font size='15' color='{theme['primary']}'><b>{val}</b></font>"
                        + (f"<br/><font size='8' color='#64748B'>{sub}</font>" if sub else "")
                    )
                    row_cells.append(Paragraph(html, ParagraphStyle("KpiCell", parent=s_cell, alignment=TA_CENTER, leading=16)))
                kt = Table([row_cells], colWidths=[col_w] * len(cards))
                kt.setStyle(TableStyle([
                    ("BACKGROUND", (0, 0), (-1, -1), c_callout),
                    ("BOX", (0, 0), (-1, -1), 0.75, c_border),
                    ("INNERGRID", (0, 0), (-1, -1), 0.75, colors.white),
                    ("TOPPADDING", (0, 0), (-1, -1), 10),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 10),
                    ("LEFTPADDING", (0, 0), (-1, -1), 6),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ]))
                story.append(kt)
                story.append(Spacer(1, 10))
        elif t in ("callout", "quote"):
            c_title = blk.get("title", "")
            c_text_val = blk.get("text", "")
            html = (f"<b><font color='{theme['primary']}'>{_safe_text(c_title)}</font></b><br/>" if c_title else "") + _safe_text(c_text_val)
            ct = Table([[Paragraph(html, s_body)]], colWidths=[avail_w])
            ct.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, -1), c_callout),
                ("LINEBEFORE", (0, 0), (0, -1), 3.5, c_accent),
                ("LEFTPADDING", (0, 0), (-1, -1), 12),
                ("RIGHTPADDING", (0, 0), (-1, -1), 12),
                ("TOPPADDING", (0, 0), (-1, -1), 8),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
            ]))
            story.append(ct)
            story.append(Spacer(1, 8))
        elif t == "table":
            header = blk.get("header") or blk.get("headers") or []
            rows = blk.get("rows") or []
            ncols = max(len(header), max((len(r) for r in rows), default=0))
            if ncols > 0:
                table_data = []
                if header:
                    padded_h = list(header) + [""] * (ncols - len(header))
                    table_data.append([Paragraph(_safe_text(h), s_cell_head) for h in padded_h])
                for r in rows:
                    padded_r = list(r) + [""] * (ncols - len(r))
                    table_data.append([Paragraph(_safe_text(c), s_cell) for c in padded_r[:ncols]])
                col_w = avail_w / ncols
                tbl = Table(table_data, colWidths=[col_w] * ncols, repeatRows=1 if header else 0)
                t_style = [
                    ("BOX", (0, 0), (-1, -1), 0.6, c_border),
                    ("INNERGRID", (0, 0), (-1, -1), 0.4, c_border),
                    ("TOPPADDING", (0, 0), (-1, -1), 6),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                    ("LEFTPADDING", (0, 0), (-1, -1), 7),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ]
                if header:
                    t_style.append(("BACKGROUND", (0, 0), (-1, 0), c_primary))
                    start_row = 1
                else:
                    start_row = 0
                for ri in range(start_row, len(table_data)):
                    if (ri - start_row) % 2 == 1:
                        t_style.append(("BACKGROUND", (0, ri), (-1, ri), c_zebra))
                tbl.setStyle(TableStyle(t_style))
                story.append(tbl)
                story.append(Spacer(1, 10))
        elif t == "kv":
            items = blk.get("items") or []
            if items:
                kv_rows = [
                    [Paragraph(f"<b>{_safe_text(k)}</b>", s_cell), Paragraph(_safe_text(v), s_cell)]
                    for k, v in items
                ]
                kvt = Table(kv_rows, colWidths=[avail_w * 0.32, avail_w * 0.68])
                kvt.setStyle(TableStyle([
                    ("LINEBELOW", (0, 0), (-1, -1), 0.4, c_border),
                    ("TOPPADDING", (0, 0), (-1, -1), 5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ]))
                story.append(kvt)
                story.append(Spacer(1, 8))
        elif t == "code":
            story.append(Preformatted(str(blk.get("text", "")), s_code))
        elif t == "rule":
            story.append(HRFlowable(width="100%", thickness=0.8, color=c_border, spaceBefore=4, spaceAfter=8))
        elif t == "spacer":
            story.append(Spacer(1, int(blk.get("pt", 10))))
        elif t == "pagebreak":
            story.append(PageBreak())

    if not story:
        story.append(Paragraph("Dokumen PDF dibuat oleh DeeperNova AI.", s_body))

    def _draw_footer(canvas, doc_obj):
        canvas.saveState()
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(c_muted)
        canvas.drawRightString(A4[0] - 2.1 * cm, 1.15 * cm, f"Halaman {doc_obj.page}")
        canvas.drawString(2.1 * cm, 1.15 * cm, "Generated by DeeperNova AI")
        canvas.restoreState()

    doc.build(story, onFirstPage=_draw_footer, onLaterPages=_draw_footer)
    return out_pdf_path


def build(spec: dict, out_pdf_path: str) -> str:
    lo_bin = shutil.which("libreoffice") or shutil.which("soffice")
    if lo_bin:
        try:
            import word_kit
            tmp_dir = tempfile.mkdtemp(prefix="pdf_kit_")
            tmp_docx = os.path.join(tmp_dir, "source_doc.docx")
            word_kit.build(spec, tmp_docx)
            lo_prof = f"file:///{tmp_dir.replace(os.sep, '/')}/lo_prof"
            subprocess.run(
                [
                    lo_bin,
                    f"-env:UserInstallation={lo_prof}",
                    "--headless", "--nologo", "--nolockcheck", "--norestore",
                    "--convert-to", "pdf", "--outdir", tmp_dir, tmp_docx,
                ],
                check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30,
            )
            gen_pdf = os.path.join(tmp_dir, "source_doc.pdf")
            if os.path.exists(gen_pdf) and os.path.getsize(gen_pdf) > 0:
                os.makedirs(os.path.dirname(os.path.abspath(out_pdf_path)), exist_ok=True)
                shutil.move(gen_pdf, out_pdf_path)
                shutil.rmtree(tmp_dir, ignore_errors=True)
                return out_pdf_path
            shutil.rmtree(tmp_dir, ignore_errors=True)
        except Exception:
            pass

    return _build_with_reportlab(spec, out_pdf_path)


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print("Pemakaian: python pdf_kit.py spec.json output.pdf", file=sys.stderr)
        sys.exit(1)
    with open(sys.argv[1], "r", encoding="utf-8") as f:
        spec_data = json.load(f)
    res = build(spec_data, sys.argv[2])
    print(f"OK -> {res}")
