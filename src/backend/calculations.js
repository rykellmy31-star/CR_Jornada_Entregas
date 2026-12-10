// =============================================================================
// CR JORNADA ENTREGAS — MOTOR DE CÁLCULOS DE TARIFAS, MOTOCICLETA E FINANÇAS
// =============================================================================

/**
 * Converte valores numéricos ou textos no padrão brasileiro (ex: "2.800,50", "7,09", "0", "")
 * Diferencia campo vazio (null) de zero (0).
 */
export function parseBrNumber(input, allowNull = true) {
  if (input === null || input === undefined) {
    return allowNull ? null : 0;
  }
  if (typeof input === 'number') {
    return Number.isFinite(input) ? input : (allowNull ? null : 0);
  }
  const raw = String(input).trim();
  if (raw === '') {
    return allowNull ? null : 0;
  }
  // Remove símbolo R$ e espaços
  let cleaned = raw.replace(/R\$\s?/gi, '').replace(/\s+/g, '');
  // Se contém vírgula e ponto (ex: 1.250,50), remove pontos de milhar e troca vírgula por ponto
  if (cleaned.includes(',') && cleaned.includes('.')) {
    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    if (lastComma > lastDot) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (cleaned.includes(',')) {
    cleaned = cleaned.replace(',', '.');
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    // Somente pontos com grupos de 3 dígitos (ex.: "1.000", "12.500") = separador de milhar brasileiro
    cleaned = cleaned.replace(/\./g, '');
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num)) {
    return allowNull ? null : 0;
  }
  return num;
}

/**
 * Arredonda apenas o valor monetário final para 2 casas decimais
 */
export function roundCurrency(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

/**
 * Formata número como moeda brasileira R$ 0,00
 */
export function formatBrCurrency(value) {
  const num = roundCurrency(value);
  return 'R$ ' + num.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Formata número decimal com vírgula brasileira
 */
export function formatBrDecimal(value, decimals = 2) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0,00';
  return num.toFixed(decimals).replace('.', ',');
}

/**
 * Seção 4 e Seção 8 — Cálculo oficial do valor da entrega
 * Utiliza distância original em metros para os cálculos e arredonda apenas o valor final para 2 casas decimais.
 *
 * @param {Object} params
 * @param {string} params.billingMode 'MONTHLY' | 'FIXED_PER_DELIVERY' | 'PER_KM'
 * @param {number} params.outboundDistanceMeters Distância de ida pelas ruas em metros
 * @param {number} [params.returnDistanceMeters] Distância de volta pelas ruas em metros (quando roundTrip = true)
 * @param {boolean|number} [params.roundTrip] Se cobra ida e volta
 * @param {number} [params.kmRate] Valor por quilômetro
 * @param {number} [params.minDeliveryFee] Valor mínimo opcional
 * @param {number} [params.additionalFee] Taxa adicional fixa opcional
 * @param {number} [params.fixedDeliveryFee] Valor fixo por entrega (para FIXED_PER_DELIVERY)
 * @param {number} [params.monthlyFee] Valor mensal do contrato (para MONTHLY)
 */
export function calculateDeliveryPricing(params) {
  const billingMode = String(params.billingMode || 'PER_KM').toUpperCase();
  const roundTrip = Boolean(Number(params.roundTrip) || params.roundTrip === true);
  const outboundMeters = Math.max(0, Number(params.outboundDistanceMeters) || 0);
  // Na cobrança de ida e volta, utiliza o percurso real de volta calculado pelas ruas
  const returnMeters = roundTrip
    ? Math.max(0, Number(params.returnDistanceMeters ?? outboundMeters) || 0)
    : 0;

  const calculatedDistanceMeters = outboundMeters;
  const calculatedDistanceKm = outboundMeters / 1000;

  const billedDistanceMeters = roundTrip ? outboundMeters + returnMeters : outboundMeters;
  const billedDistanceKm = billedDistanceMeters / 1000;

  const kmRate = Math.max(0, Number(params.kmRate) || 0);
  const minDeliveryFee = Math.max(0, Number(params.minDeliveryFee) || 0);
  const additionalFee = Math.max(0, Number(params.additionalFee) || 0);
  const fixedDeliveryFee = Math.max(0, Number(params.fixedDeliveryFee) || 0);
  const monthlyFee = Math.max(0, Number(params.monthlyFee) || 0);

  let appliedRate = 0;
  let finalDeliveryFee = 0;
  let isIncludedInMonthly = 0;
  let displayLabel = '';

  if (billingMode === 'MONTHLY') {
    appliedRate = roundCurrency(monthlyFee);
    finalDeliveryFee = 0; // Entregas não geram cobranças individuais adicionais
    isIncludedInMonthly = 1;
    displayLabel = 'Entrega inclusa na mensalidade';
  } else if (billingMode === 'FIXED_PER_DELIVERY') {
    appliedRate = roundCurrency(fixedDeliveryFee);
    finalDeliveryFee = roundCurrency(fixedDeliveryFee);
    isIncludedInMonthly = 0;
    displayLabel = formatBrCurrency(finalDeliveryFee) + ' (Valor fixo por entrega)';
  } else {
    // PER_KM: Valor da entrega = (distância_cobrada_metros / 1000) * tarifa_por_km + taxa_adicional
    appliedRate = roundCurrency(kmRate);
    const rawCalculated = (billedDistanceMeters / 1000) * kmRate + additionalFee;
    const withMinApplied = minDeliveryFee > 0 ? Math.max(minDeliveryFee, rawCalculated) : rawCalculated;
    finalDeliveryFee = roundCurrency(withMinApplied);
    isIncludedInMonthly = 0;
    displayLabel = formatBrCurrency(finalDeliveryFee);
  }

  return {
    billing_mode: billingMode,
    round_trip: roundTrip ? 1 : 0,
    outbound_distance_meters: Math.round(outboundMeters),
    return_distance_meters: Math.round(returnMeters),
    calculated_distance_meters: Math.round(calculatedDistanceMeters),
    calculated_distance_km: Number(calculatedDistanceKm.toFixed(3)),
    billed_distance_meters: Math.round(billedDistanceMeters),
    billed_distance_km: Number(billedDistanceKm.toFixed(3)),
    applied_rate: appliedRate,
    additional_fee: roundCurrency(additionalFee),
    minimum_fee: roundCurrency(minDeliveryFee),
    final_delivery_fee: finalDeliveryFee,
    is_included_in_monthly: isIncludedInMonthly,
    display_label: displayLabel
  };
}

/**
 * Seção 13 & 14 — Cálculos automáticos da motocicleta e rentabilidade operacional
 * Trata divisões por zero e configurações incompletas sem gerar erros.
 */
export function calculateMotorcycleMetrics(motoConfig, periodStats = {}) {
  const incompleteParams = [];

  const fuelPrice = parseBrNumber(motoConfig?.fuel_price_per_liter, true);
  const avgConsumption = parseBrNumber(motoConfig?.avg_consumption_kml, true);
  const avgDailyKm = parseBrNumber(motoConfig?.avg_daily_km, true);
  const workDaysPerWeek = parseBrNumber(motoConfig?.work_days_per_week, true);

  const oilPricePerLiter = parseBrNumber(motoConfig?.oil_price_per_liter, false);
  const oilLiters = parseBrNumber(motoConfig?.oil_liters_per_change, false);
  const oilLabor = parseBrNumber(motoConfig?.oil_labor_cost, false);
  const explicitOilTotal = parseBrNumber(motoConfig?.oil_total_cost, true);
  const computedOilTotal =
    explicitOilTotal !== null && explicitOilTotal > 0
      ? explicitOilTotal
      : oilPricePerLiter * oilLiters + oilLabor;
  const oilIntervalKm = parseBrNumber(motoConfig?.oil_change_interval_km, true);

  const frontTireCost = parseBrNumber(motoConfig?.front_tire_cost, false);
  const frontTireLifespanKm = parseBrNumber(motoConfig?.front_tire_lifespan_km, true);
  const rearTireCost = parseBrNumber(motoConfig?.rear_tire_cost, false);
  const rearTireLifespanKm = parseBrNumber(motoConfig?.rear_tire_lifespan_km, true);

  const drivetrainCost = parseBrNumber(motoConfig?.drivetrain_cost, false);
  const drivetrainLifespanKm = parseBrNumber(motoConfig?.drivetrain_lifespan_km, true);

  const otherMaintCost = parseBrNumber(motoConfig?.other_maintenance_cost, false);
  const otherMaintIntervalKm = parseBrNumber(motoConfig?.other_maintenance_interval_km, true);

  // 1. Combustível por km = preço do litro ÷ consumo médio
  let fuelCostPerKm = 0;
  if (!fuelPrice || fuelPrice <= 0) incompleteParams.push('Preço do combustível');
  if (!avgConsumption || avgConsumption <= 0) {
    incompleteParams.push('Consumo médio (km/l)');
  } else if (fuelPrice > 0) {
    fuelCostPerKm = fuelPrice / avgConsumption;
  }

  // 2. Óleo por km = custo total da troca ÷ intervalo entre trocas
  let oilCostPerKm = 0;
  if (!oilIntervalKm || oilIntervalKm <= 0) {
    incompleteParams.push('Intervalo entre trocas de óleo');
  } else {
    oilCostPerKm = computedOilTotal / oilIntervalKm;
  }

  // 3. Pneu por km = valor do pneu ÷ vida útil em quilômetros (dianteiro + traseiro)
  let frontTireCostPerKm = 0;
  if (frontTireCost > 0 && (!frontTireLifespanKm || frontTireLifespanKm <= 0)) {
    incompleteParams.push('Vida útil do pneu dianteiro');
  } else if (frontTireLifespanKm > 0) {
    frontTireCostPerKm = frontTireCost / frontTireLifespanKm;
  }

  let rearTireCostPerKm = 0;
  if (rearTireCost > 0 && (!rearTireLifespanKm || rearTireLifespanKm <= 0)) {
    incompleteParams.push('Vida útil do pneu traseiro');
  } else if (rearTireLifespanKm > 0) {
    rearTireCostPerKm = rearTireCost / rearTireLifespanKm;
  }

  const tiresCostPerKm = frontTireCostPerKm + rearTireCostPerKm;

  // 4. Relação por km = valor do kit ÷ vida útil em quilômetros
  let drivetrainCostPerKm = 0;
  if (drivetrainCost > 0 && (!drivetrainLifespanKm || drivetrainLifespanKm <= 0)) {
    incompleteParams.push('Vida útil do kit de relação');
  } else if (drivetrainLifespanKm > 0) {
    drivetrainCostPerKm = drivetrainCost / drivetrainLifespanKm;
  }

  // Outras manutenções por km (se configuradas)
  let otherMaintCostPerKm = 0;
  if (otherMaintCost > 0 && otherMaintIntervalKm > 0) {
    otherMaintCostPerKm = otherMaintCost / otherMaintIntervalKm;
  }

  // 5. Custo operacional por km = soma dos custos proporcionais por quilômetro
  const operationalCostPerKm =
    fuelCostPerKm + oilCostPerKm + tiresCostPerKm + drivetrainCostPerKm + otherMaintCostPerKm;

  // Projeções diárias, semanais e mensais de combustível
  const safeDailyKm = avgDailyKm && avgDailyKm > 0 ? avgDailyKm : 0;
  const safeWorkDays = workDaysPerWeek && workDaysPerWeek > 0 ? workDaysPerWeek : 0;
  if (!avgDailyKm || avgDailyKm <= 0) incompleteParams.push('Quilometragem média diária');
  if (!workDaysPerWeek || workDaysPerWeek <= 0) incompleteParams.push('Dias trabalhados na semana');

  const estimatedDailyFuelLiters = avgConsumption > 0 ? safeDailyKm / avgConsumption : 0;
  const estimatedDailyFuelCost = estimatedDailyFuelLiters * (fuelPrice || 0);
  const estimatedWeeklyFuelCost = estimatedDailyFuelCost * safeWorkDays;
  // Média mensal comercial de 4,333 semanas (ex: 6 dias/sem = 26 dias/mês)
  const estimatedMonthlyWorkDays = Math.round(safeWorkDays * (52 / 12));
  const estimatedMonthlyFuelCost = estimatedDailyFuelCost * estimatedMonthlyWorkDays;
  const estimatedMonthlyOperationalCost = safeDailyKm * estimatedMonthlyWorkDays * operationalCostPerKm;

  // Indicadores do período (com base nas entregas e receitas reais ou projetadas)
  const completedDeliveries = Math.max(0, Number(periodStats.completedDeliveries) || 0);
  const periodRevenue = Math.max(0, Number(periodStats.periodRevenue) || 0);
  // Se houver km real percorrido registrado no período, usa o maior ou o informado, mantendo ambos separados
  const billedDistanceKm = Math.max(0, Number(periodStats.billedDistanceKm) || 0);
  const realDistanceKm = Math.max(0, Number(periodStats.realDistanceKm) || 0);
  const effectiveKmForEstimate = realDistanceKm > 0 ? realDistanceKm : billedDistanceKm;

  const periodOperationalCost =
    periodStats.explicitOperationalCost !== undefined
      ? Number(periodStats.explicitOperationalCost)
      : effectiveKmForEstimate * operationalCostPerKm;

  // Receita média por entrega = receita do período ÷ quantidade de entregas concluídas
  const avgRevenuePerDelivery =
    completedDeliveries > 0 ? periodRevenue / completedDeliveries : 0;

  // Custo médio por entrega = custo operacional do período ÷ quantidade de entregas concluídas
  const avgCostPerDelivery =
    completedDeliveries > 0 ? periodOperationalCost / completedDeliveries : 0;

  // Lucro estimado por entrega
  const estimatedProfitPerDelivery = avgRevenuePerDelivery - avgCostPerDelivery;

  // Lucro estimado = receita − custos operacionais estimados
  const estimatedProfit = periodRevenue - periodOperationalCost;

  // Margem de lucro = lucro ÷ receita × 100
  const profitMarginPct = periodRevenue > 0 ? (estimatedProfit / periodRevenue) * 100 : 0;

  return {
    is_complete: incompleteParams.length === 0,
    incomplete_params: incompleteParams,
    status_message:
      incompleteParams.length === 0
        ? 'Cálculo completo'
        : `Cálculo incompleto: informe ${incompleteParams.join(', ')}`,
    oil_total_cost: roundCurrency(computedOilTotal),
    fuel_cost_per_km: Number(fuelCostPerKm.toFixed(4)),
    oil_cost_per_km: Number(oilCostPerKm.toFixed(4)),
    front_tire_cost_per_km: Number(frontTireCostPerKm.toFixed(4)),
    rear_tire_cost_per_km: Number(rearTireCostPerKm.toFixed(4)),
    tires_cost_per_km: Number(tiresCostPerKm.toFixed(4)),
    drivetrain_cost_per_km: Number(drivetrainCostPerKm.toFixed(4)),
    other_maintenance_cost_per_km: Number(otherMaintCostPerKm.toFixed(4)),
    operational_cost_per_km: Number(operationalCostPerKm.toFixed(4)),
    estimated_daily_fuel_liters: Number(estimatedDailyFuelLiters.toFixed(2)),
    estimated_daily_fuel_cost: roundCurrency(estimatedDailyFuelCost),
    estimated_weekly_fuel_cost: roundCurrency(estimatedWeeklyFuelCost),
    estimated_monthly_work_days: estimatedMonthlyWorkDays,
    estimated_monthly_fuel_cost: roundCurrency(estimatedMonthlyFuelCost),
    estimated_monthly_operational_cost: roundCurrency(estimatedMonthlyOperationalCost),
    completed_deliveries: completedDeliveries,
    billed_distance_km: Number(billedDistanceKm.toFixed(2)),
    real_distance_km: Number(realDistanceKm.toFixed(2)),
    period_revenue: roundCurrency(periodRevenue),
    period_operational_cost: roundCurrency(periodOperationalCost),
    avg_revenue_per_delivery: roundCurrency(avgRevenuePerDelivery),
    avg_cost_per_delivery: roundCurrency(avgCostPerDelivery),
    estimated_profit_per_delivery: roundCurrency(estimatedProfitPerDelivery),
    estimated_profit: roundCurrency(estimatedProfit),
    profit_margin_pct: Number(profitMarginPct.toFixed(2))
  };
}

/**
 * Seção 15 — Cálculo de status de manutenção preventiva (óleo, pneus, relação)
 */
export function calculateMaintenanceStatus(motoConfig) {
  const currentKm = Number(motoConfig?.current_odometer_km) || 0;
  const lastOilKm = Number(motoConfig?.last_oil_change_km) || 0;
  const oilIntervalKm = Number(motoConfig?.oil_change_interval_km) || 1000;
  const alertKmBefore = Number(motoConfig?.maintenance_alert_km_before) ?? 100;

  const nextOilChangeKm = lastOilKm + oilIntervalKm;
  const kmRemainingOil = nextOilChangeKm - currentKm;

  let oilStatus = 'EM_DIA';
  let oilStatusLabel = 'Em dia';
  if (kmRemainingOil <= 0) {
    oilStatus = 'VENCIDA';
    oilStatusLabel = `Troca vencida há ${Math.abs(Math.round(kmRemainingOil))} km`;
  } else if (kmRemainingOil <= alertKmBefore) {
    oilStatus = 'ALERTA_PREVENTIVO';
    oilStatusLabel = `Atenção: faltam ${Math.round(kmRemainingOil)} km para a troca`;
  }

  // Previsão pneu dianteiro
  const lastFrontTireKm = Number(motoConfig?.last_front_tire_change_km) || 0;
  const frontTireLifespanKm = Number(motoConfig?.front_tire_lifespan_km) || 18000;
  const nextFrontTireKm = lastFrontTireKm + frontTireLifespanKm;
  const kmRemainingFrontTire = nextFrontTireKm - currentKm;

  // Previsão pneu traseiro
  const lastRearTireKm = Number(motoConfig?.last_rear_tire_change_km) || 0;
  const rearTireLifespanKm = Number(motoConfig?.rear_tire_lifespan_km) || 14000;
  const nextRearTireKm = lastRearTireKm + rearTireLifespanKm;
  const kmRemainingRearTire = nextRearTireKm - currentKm;

  // Previsão relação
  const lastDrivetrainKm = Number(motoConfig?.last_drivetrain_change_km) || 0;
  const drivetrainLifespanKm = Number(motoConfig?.drivetrain_lifespan_km) || 20000;
  const nextDrivetrainKm = lastDrivetrainKm + drivetrainLifespanKm;
  const kmRemainingDrivetrain = nextDrivetrainKm - currentKm;

  const shouldTriggerAlert =
    kmRemainingOil <= alertKmBefore &&
    Number(motoConfig?.last_alert_sent_for_cycle_km || 0) < nextOilChangeKm;

  return {
    model: motoConfig?.model || 'Honda XRE 190',
    current_odometer_km: currentKm,
    last_oil_change_km: lastOilKm,
    oil_change_interval_km: oilIntervalKm,
    next_oil_change_km: nextOilChangeKm,
    km_remaining_oil: Number(kmRemainingOil.toFixed(1)),
    alert_km_before: alertKmBefore,
    oil_status: oilStatus,
    oil_status_label: oilStatusLabel,
    should_trigger_whatsapp_alert: shouldTriggerAlert,
    front_tire: {
      last_change_km: lastFrontTireKm,
      lifespan_km: frontTireLifespanKm,
      next_change_km: nextFrontTireKm,
      km_remaining: Number(kmRemainingFrontTire.toFixed(1))
    },
    rear_tire: {
      last_change_km: lastRearTireKm,
      lifespan_km: rearTireLifespanKm,
      next_change_km: nextRearTireKm,
      km_remaining: Number(kmRemainingRearTire.toFixed(1))
    },
    drivetrain: {
      last_change_km: lastDrivetrainKm,
      lifespan_km: drivetrainLifespanKm,
      next_change_km: nextDrivetrainKm,
      km_remaining: Number(kmRemainingDrivetrain.toFixed(1))
    }
  };
}
