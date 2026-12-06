import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export async function createServiceContractPdf(): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const form = pdfDoc.getForm();

  // Page 1
  const page1 = pdfDoc.addPage([595.28, 841.89]); // A4
  const { width, height } = page1.getSize();

  // Header band
  page1.drawRectangle({
    x: 0,
    y: height - 92,
    width,
    height: 92,
    color: rgb(0.14, 0.65, 0.87),
  });

  page1.drawText('CONTRAT DE PRESTATION DE SERVICES', {
    x: 44,
    y: height - 48,
    size: 18,
    font: bold,
    color: rgb(1, 1, 1),
  });
  page1.drawText('Document interactif remplissable et signable électroniquement', {
    x: 44,
    y: height - 68,
    size: 10.5,
    font,
    color: rgb(0.92, 0.98, 1),
  });

  // Section 1
  page1.drawText('1. Identification du Client', {
    x: 44,
    y: height - 130,
    size: 13,
    font: bold,
    color: rgb(0.1, 0.14, 0.2),
  });

  const drawFieldLabel = (label: string, x: number, y: number) => {
    page1.drawText(label, { x, y, size: 10, font: bold, color: rgb(0.28, 0.34, 0.42) });
  };

  drawFieldLabel('Nom et Prénom / Raison sociale :', 44, height - 160);
  const clientName = form.createTextField('client_nom');
  clientName.setText('');
  clientName.addToPage(page1, {
    x: 44,
    y: height - 190,
    width: 507,
    height: 24,
    borderWidth: 1,
    borderColor: rgb(0.75, 0.8, 0.86),
    backgroundColor: rgb(0.97, 0.99, 1),
  });

  drawFieldLabel('Adresse email professionnelle :', 44, height - 215);
  const clientEmail = form.createTextField('client_email');
  clientEmail.addToPage(page1, {
    x: 44,
    y: height - 245,
    width: 245,
    height: 24,
    borderWidth: 1,
    borderColor: rgb(0.75, 0.8, 0.86),
    backgroundColor: rgb(0.97, 0.99, 1),
  });

  drawFieldLabel('Numéro SIRET / ID :', 306, height - 215);
  const clientSiret = form.createTextField('client_siret');
  clientSiret.addToPage(page1, {
    x: 306,
    y: height - 245,
    width: 245,
    height: 24,
    borderWidth: 1,
    borderColor: rgb(0.75, 0.8, 0.86),
    backgroundColor: rgb(0.97, 0.99, 1),
  });

  drawFieldLabel('Adresse complète :', 44, height - 270);
  const clientAddr = form.createTextField('client_adresse');
  clientAddr.addToPage(page1, {
    x: 44,
    y: height - 300,
    width: 507,
    height: 24,
    borderWidth: 1,
    borderColor: rgb(0.75, 0.8, 0.86),
    backgroundColor: rgb(0.97, 0.99, 1),
  });

  // Section 2
  page1.drawText('2. Objet et Conditions Financières', {
    x: 44,
    y: height - 344,
    size: 13,
    font: bold,
    color: rgb(0.1, 0.14, 0.2),
  });

  const clauses = [
    'Le Prestataire s’engage à réaliser les livrables convenus selon le cahier des charges validé',
    'entre les parties. La propriété intellectuelle des développements est transférée au Client',
    'après règlement intégral des honoraires indiqués ci-dessous.',
  ];
  clauses.forEach((line, idx) => {
    page1.drawText(line, {
      x: 44,
      y: height - 368 - idx * 16,
      size: 10.5,
      font,
      color: rgb(0.24, 0.29, 0.36),
    });
  });

  drawFieldLabel('Montant forfaitaire HT (€) :', 44, height - 434);
  const montantField = form.createTextField('montant_ht');
  montantField.setText('2 450,00 €');
  montantField.addToPage(page1, {
    x: 44,
    y: height - 464,
    width: 245,
    height: 24,
    borderWidth: 1,
    borderColor: rgb(0.75, 0.8, 0.86),
    backgroundColor: rgb(0.97, 0.99, 1),
  });

  drawFieldLabel('Date de début prévue :', 306, height - 434);
  const dateDebutField = form.createTextField('date_debut');
  dateDebutField.setText('15/12/2026');
  dateDebutField.addToPage(page1, {
    x: 306,
    y: height - 464,
    width: 245,
    height: 24,
    borderWidth: 1,
    borderColor: rgb(0.75, 0.8, 0.86),
    backgroundColor: rgb(0.97, 0.99, 1),
  });

  drawFieldLabel('Notes complémentaires / Remarques :', 44, height - 492);
  const notesField = form.createTextField('notes_prestation');
  notesField.enableMultiline();
  notesField.addToPage(page1, {
    x: 44,
    y: height - 558,
    width: 507,
    height: 58,
    borderWidth: 1,
    borderColor: rgb(0.75, 0.8, 0.86),
    backgroundColor: rgb(0.97, 0.99, 1),
  });

  // Checkboxes
  const acceptCheck = form.createCheckBox('accepte_cgv');
  acceptCheck.addToPage(page1, {
    x: 44,
    y: height - 600,
    width: 16,
    height: 16,
    borderWidth: 1,
    borderColor: rgb(0.35, 0.42, 0.5),
  });
  page1.drawText('Je reconnais avoir lu et accepté les conditions générales de prestation.', {
    x: 68,
    y: height - 596,
    size: 10.5,
    font,
    color: rgb(0.18, 0.23, 0.3),
  });

  const urgentCheck = form.createCheckBox('traitement_prioritaire');
  urgentCheck.addToPage(page1, {
    x: 44,
    y: height - 626,
    width: 16,
    height: 16,
    borderWidth: 1,
    borderColor: rgb(0.35, 0.42, 0.5),
  });
  page1.drawText('Option livraison prioritaire sous 48 heures ouvrées.', {
    x: 68,
    y: height - 622,
    size: 10.5,
    font,
    color: rgb(0.18, 0.23, 0.3),
  });

  // Signature area
  page1.drawText('3. Validation & Signature', {
    x: 44,
    y: height - 664,
    size: 13,
    font: bold,
    color: rgb(0.1, 0.14, 0.2),
  });

  drawFieldLabel('Fait à :', 44, height - 688);
  const lieuField = form.createTextField('fait_a');
  lieuField.addToPage(page1, {
    x: 90,
    y: height - 694,
    width: 190,
    height: 22,
    borderWidth: 1,
    borderColor: rgb(0.75, 0.8, 0.86),
    backgroundColor: rgb(0.97, 0.99, 1),
  });

  drawFieldLabel('Le :', 306, height - 688);
  const dateSigField = form.createTextField('date_signature');
  dateSigField.addToPage(page1, {
    x: 332,
    y: height - 694,
    width: 219,
    height: 22,
    borderWidth: 1,
    borderColor: rgb(0.75, 0.8, 0.86),
    backgroundColor: rgb(0.97, 0.99, 1),
  });

  // Signature box
  page1.drawRectangle({
    x: 44,
    y: 44,
    width: 245,
    height: 82,
    borderWidth: 1,
    borderColor: rgb(0.68, 0.74, 0.82),
    color: rgb(0.98, 0.99, 1),
  });
  page1.drawText('Signature du Client (précédée de « Bon pour accord »)', {
    x: 52,
    y: 112,
    size: 8.5,
    font,
    color: rgb(0.45, 0.5, 0.58),
  });

  page1.drawRectangle({
    x: 306,
    y: 44,
    width: 245,
    height: 82,
    borderWidth: 1,
    borderColor: rgb(0.68, 0.74, 0.82),
    color: rgb(0.98, 0.99, 1),
  });
  page1.drawText('Cachet et Signature du Prestataire', {
    x: 314,
    y: 112,
    size: 8.5,
    font,
    color: rgb(0.45, 0.5, 0.58),
  });

  // Page 2 - Annexe Technique
  const page2 = pdfDoc.addPage([595.28, 841.89]);
  page2.drawText('ANNEXE TECHNIQUE & CALENDRIER', {
    x: 44,
    y: height - 56,
    size: 15,
    font: bold,
    color: rgb(0.14, 0.65, 0.87),
  });
  page2.drawLine({
    start: { x: 44, y: height - 68 },
    end: { x: width - 44, y: height - 68 },
    thickness: 1,
    color: rgb(0.84, 0.88, 0.92),
  });

  const annexeLines = [
    'Jalon 1 : Cadrage fonctionnel et validation des maquettes — Semaine 1',
    'Jalon 2 : Intégration technique, tests unitaires et sécurité — Semaine 2',
    'Jalon 3 : Recette client, signature PV de livraison et mise en production — Semaine 3',
    '',
    'Vous pouvez annoter, surligner ou apposer votre paraphe en bas de cette annexe.',
  ];
  annexeLines.forEach((line, idx) => {
    page2.drawText(line, {
      x: 44,
      y: height - 104 - idx * 20,
      size: 10.5,
      font,
      color: rgb(0.24, 0.29, 0.36),
    });
  });

  drawFieldLabel('Paraphe / Observations sur l’annexe :', 44, height - 240);
  const annexeObs = form.createTextField('annexe_observations');
  annexeObs.enableMultiline();
  annexeObs.addToPage(page2, {
    x: 44,
    y: height - 330,
    width: 507,
    height: 80,
    borderWidth: 1,
    borderColor: rgb(0.75, 0.8, 0.86),
    backgroundColor: rgb(0.97, 0.99, 1),
  });

  return pdfDoc.save();
}

export async function createOrderFormPdf(): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const form = pdfDoc.getForm();

  const page = pdfDoc.addPage([595.28, 841.89]);
  const { width, height } = page.getSize();

  page.drawText('BON DE COMMANDE MATÉRIEL', {
    x: 44,
    y: height - 56,
    size: 18,
    font: bold,
    color: rgb(0.12, 0.16, 0.24),
  });
  page.drawText('Référence interne : BC-2026-0482', {
    x: 44,
    y: height - 76,
    size: 10.5,
    font,
    color: rgb(0.42, 0.48, 0.56),
  });
  page.drawLine({
    start: { x: 44, y: height - 90 },
    end: { x: width - 44, y: height - 90 },
    thickness: 1.5,
    color: rgb(0.14, 0.65, 0.87),
  });

  page.drawText('Service Demandeur :', { x: 44, y: height - 122, size: 10, font: bold, color: rgb(0.25, 0.3, 0.38) });
  const dept = form.createTextField('service_demandeur');
  dept.addToPage(page, {
    x: 44,
    y: height - 152,
    width: 245,
    height: 24,
    borderWidth: 1,
    borderColor: rgb(0.75, 0.8, 0.86),
    backgroundColor: rgb(0.97, 0.99, 1),
  });

  page.drawText('Responsable :', { x: 306, y: height - 122, size: 10, font: bold, color: rgb(0.25, 0.3, 0.38) });
  const manager = form.createTextField('responsable');
  manager.addToPage(page, {
    x: 306,
    y: height - 152,
    width: 245,
    height: 24,
    borderWidth: 1,
    borderColor: rgb(0.75, 0.8, 0.86),
    backgroundColor: rgb(0.97, 0.99, 1),
  });

  // Table header
  page.drawRectangle({
    x: 44,
    y: height - 210,
    width: 507,
    height: 26,
    color: rgb(0.93, 0.96, 0.99),
  });
  page.drawText('Désignation', { x: 54, y: height - 201, size: 10, font: bold, color: rgb(0.15, 0.2, 0.28) });
  page.drawText('Qté', { x: 360, y: height - 201, size: 10, font: bold, color: rgb(0.15, 0.2, 0.28) });
  page.drawText('Total HT', { x: 455, y: height - 201, size: 10, font: bold, color: rgb(0.15, 0.2, 0.28) });

  const items = [
    ['Tablette Android Durcie 11"', '2', '980,00 €'],
    ['Stylet capacitif haute précision', '4', '180,00 €'],
    ['Station d’accueil USB-C Pro', '2', '240,00 €'],
  ];

  items.forEach(([label, qty, price], idx) => {
    const y = height - 236 - idx * 28;
    page.drawText(label, { x: 54, y, size: 10, font, color: rgb(0.2, 0.25, 0.32) });
    page.drawText(qty, { x: 365, y, size: 10, font, color: rgb(0.2, 0.25, 0.32) });
    page.drawText(price, { x: 455, y, size: 10, font, color: rgb(0.2, 0.25, 0.32) });
    page.drawLine({
      start: { x: 44, y: y - 10 },
      end: { x: 551, y: y - 10 },
      thickness: 0.5,
      color: rgb(0.86, 0.89, 0.93),
    });
  });

  page.drawText('Total TTC (TVA 20%) : 1 680,00 €', {
    x: 345,
    y: height - 344,
    size: 11.5,
    font: bold,
    color: rgb(0.1, 0.15, 0.22),
  });

  const bonPourAccord = form.createCheckBox('validation_direction');
  bonPourAccord.addToPage(page, {
    x: 44,
    y: height - 395,
    width: 16,
    height: 16,
    borderWidth: 1,
    borderColor: rgb(0.35, 0.42, 0.5),
  });
  page.drawText('Validation budgétaire approuvée pour commande immédiate', {
    x: 68,
    y: height - 391,
    size: 10.5,
    font,
    color: rgb(0.18, 0.23, 0.3),
  });

  page.drawRectangle({
    x: 44,
    y: 80,
    width: 260,
    height: 90,
    borderWidth: 1,
    borderColor: rgb(0.7, 0.75, 0.82),
    color: rgb(0.98, 0.99, 1),
  });
  page.drawText('Signature & Visa Direction', {
    x: 54,
    y: 152,
    size: 9,
    font,
    color: rgb(0.45, 0.5, 0.58),
  });

  return pdfDoc.save();
}

export async function createBlankDocumentPdf(title = 'Nouveau Document'): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const page = pdfDoc.addPage([595.28, 841.89]);
  const { height } = page.getSize();

  page.drawText(title, {
    x: 48,
    y: height - 64,
    size: 18,
    font: bold,
    color: rgb(0.12, 0.16, 0.24),
  });
  page.drawText('Document vierge créé dans Pivot — Utilisez les outils Remplir et Signer.', {
    x: 48,
    y: height - 88,
    size: 10,
    font,
    color: rgb(0.45, 0.5, 0.58),
  });

  return pdfDoc.save();
}
