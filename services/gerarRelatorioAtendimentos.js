const PDFDocument = require("pdfkit");
const pool = require("../config/database");

function formataData(dataStr) {
  if (!dataStr) return "";
  const dt = new Date(dataStr);
  return dt.toLocaleDateString("pt-BR");
}

async function gerarRelatorioAtendimentos(dataInicio, dataFim) {
   const [ano, mes, dia] = dataInicio.split("-");
    const dataFormatadaInicial = `${dia}/${mes}/${ano}`;
    const [ano2, mes2, dia2] = dataFim.split("-");
    const dataFormatadaFinal = `${dia2}/${mes2}/${ano2}`
  
  const doc = new PDFDocument({
    margin: 20,
    size: "A4",
    info: {
      Title: "Relatório de Atendimentos",
      Author: "GHosp",
      Subject: "Relatório de Atendimentos",
    },
  });

  const desenharCabecalho = () => {
    doc.image("public/logo.png", doc.page.margins.left, 10, { width: 150 });

    doc
      .font("Helvetica-Bold")
      .fontSize(16)
      .fillColor("#333333")
      .text("RELATÓRIO DE ATENDIMENTOS", doc.page.width / 2, 30, {
        align: "center",
      });

    doc
      .fontSize(10)
      .fillColor("#333333")
      .text(`Período: ${dataFormatadaInicial} a ${dataFormatadaFinal}`, {
        align: "center",
      });

    doc
      .strokeColor("#666666")
      .lineWidth(1)
      .moveTo(doc.page.margins.left, 60)
      .lineTo(doc.page.width - doc.page.margins.right, 60)
      .stroke();

    doc.y = 70;
  };

  doc.on("pageAdded", desenharCabecalho);
  desenharCabecalho();

  try {
    const query = `
      SELECT 
        nome_paciente, 
        nro_intern, 
        data_intern, 
        int_hora, 
        data_alta, 
        alta_hora,
        (SELECT descricao FROM public.convenio pc WHERE pc.convenio = ate.convenio) AS convenio,
        (SELECT nome FROM public.medicos WHERE id = med_responsavel) AS medico,
        (SELECT descricao FROM public.clinica WHERE clinica = ate.clinica) AS convenio_clinica,
        (SELECT descricao FROM gestho.caracinterns WHERE id = caracintern_id) AS caract
      FROM public.intern ate 
      WHERE tipo_pac = 2 
        AND caracintern_id NOT IN (1)
        AND data_intern BETWEEN $1::date AND $2::date
      ORDER BY data_intern, int_hora
    `;

    const { rows } = await pool.query(query, [dataInicio, dataFim]);

    if (rows.length === 0) {
      doc.text("Nenhum atendimento encontrado no período informado.");
    } else {
      rows.forEach((row, index) => {
        if (index > 0 && index % 13 === 0) doc.addPage();

        const leftX = doc.page.margins.left;
        doc
          .font("Helvetica-Bold")
          .fontSize(10)
          .text(`Paciente: ${row.nome_paciente || ""}`, leftX);

        const rightX = doc.page.width / 2 + 10;
        let currentY = doc.y;

        doc
          .font("Helvetica")
          .fontSize(9)
          .text(`Nº Internação: ${row.nro_intern || ""}`, leftX, currentY)
          .text(
            `Data Internação: ${formataData(row.data_intern)} ${
              row.int_hora || ""
            }`,
            leftX + 100,
            currentY
          )
          .text(
            `Data Alta: ${
              row.data_alta
                ? formataData(row.data_alta) + " " + (row.alta_hora || "")
                : "Ainda internado"
            }`,
            leftX + 300,
            currentY
          );
        currentY = doc.y;
        doc
          .text(`Convênio: ${row.convenio || ""}`, leftX, currentY)
          .text(`Clínica: ${row.convenio_clinica || ""}`, leftX + 200, currentY)
          .text(
            `Característica Internação: ${row.caract || ""}`,
            leftX + 350,
            currentY
          )
          .text(`Médico Responsável: ${row.medico || ""}`, leftX, doc.y);

        doc
          .strokeColor("#cccccc")
          .lineWidth(0.5)
          .moveTo(leftX, doc.y + 2)
          .lineTo(doc.page.width - doc.page.margins.right, doc.y + 2)
          .stroke();

        doc.moveDown(1);
      });

      // Calcular quantidade por convênio
      const convenios = {};
      rows.forEach((row) => {
        const conv = row.convenio || "Não informado";
        convenios[conv] = (convenios[conv] || 0) + 1;
      });

      // Adiciona uma nova página para o resumo final
      doc.addPage();
      desenharCabecalho();

      // Total geral
      doc
        .font("Helvetica-Bold")
        .fontSize(12)
        .fillColor("#000")
        .text(`Total de atendimentos no período: ${rows.length}`, {
          align: "center",
        });

      doc.moveDown(1);

      // Detalhamento por convênio
      doc
        .font("Helvetica-Bold")
        .fontSize(11)
        .text("Quantidade por Convênio:", {
          align: "left",
        });

      doc.moveDown(0.5);

      Object.entries(convenios).forEach(([conv, qtd]) => {
        doc
          .font("Helvetica")
          .fontSize(10)
          .text(`- ${conv}: ${qtd} atendimentos`);
      });
    }

    doc
      .fontSize(8)
      .fillColor("#555")
      .text(
        `Documento gerado em: ${new Date().toLocaleString("pt-BR")}`,
        doc.page.margins.left,
        doc.page.height - 40
      );

    doc.end();
    return doc;
  } catch (err) {
    console.error("Erro ao gerar PDF:", err);
    doc.end();
    throw err;
  }
}

module.exports = { gerarRelatorioAtendimentos };
