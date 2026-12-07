const repository = require('./questionBank.repository');
const pool = require('../../db');
const { validQuestion } = require('../questions/question.validation');
const { withEditableQuiz } = require('../questions/questions.service');
// The bank holds multiple-choice and open-ended questions only: a 3D question depends on a model and its labels, which the bank
// does not store (the quiz screen already hides "save to bank" for them).
const BANK_FORMATS = ['mcq', 'open_ended'];
const badCategory = (category) => category !== undefined && category !== null && (typeof category !== 'string' || category.length > 100);
async function listQuestions(input) {
    const outcomeMeta = { headers: {}, cookies: [] };
    const rows = (await repository.listQuestions([input.user.id])).rows;
    return ({ ...outcomeMeta, status: 200, kind: 'json', body: rows });
}
async function saveFromQuiz(input) {
    const outcomeMeta = { headers: {}, cookies: [] };
    const q = (await repository.findQuizQuestion([input.params.id])).rows[0];
    if (!q)
        return ({ ...outcomeMeta, status: 404, kind: 'status' });
    if (!BANK_FORMATS.includes(q.format))
        return ({ ...outcomeMeta, status: 400, kind: 'json', body: { message: 'Only multiple-choice and open-ended questions can be saved to the question bank' } });
    if (badCategory(input.body.category))
        return ({ ...outcomeMeta, status: 400, kind: 'json', body: { message: 'The body system must be 100 characters or fewer' } });
    const row = (await repository.insertBankQuestion([q.question, q.format, input.body.category || q.category, q.option_a, q.option_b, q.option_c, q.option_d, q.correct_option, q.model_answer, input.user.id])).rows[0];
    return ({ ...outcomeMeta, status: 201, kind: 'json', body: row });
}
async function updateQuestion(input) {
    const outcomeMeta = { headers: {}, cookies: [] };
    const q = input.body;
    if (!BANK_FORMATS.includes(q.format) || !validQuestion(q))
        return ({ ...outcomeMeta, status: 400, kind: 'json', body: { message: 'Complete the question and its answer fields (body system up to 100 characters)' } });
    const row = (await repository.updateBankQuestion([q.question, q.format, q.category || null, q.format === 'mcq' ? q.option_a : null, q.format === 'mcq' ? q.option_b : null, q.format === 'mcq' ? q.option_c : null, q.format === 'mcq' ? q.option_d : null, q.format === 'mcq' ? q.correct_option : null, q.format === 'open_ended' ? q.model_answer : null, input.params.id])).rows[0];
    if (!row)
        return ({ ...outcomeMeta, status: 404, kind: 'status' });
    return ({ ...outcomeMeta, status: 200, kind: 'json', body: row });
}
async function deleteQuestion(input) {
    const outcomeMeta = { headers: {}, cookies: [] };
    await repository.deleteBankQuestion([input.params.id]);
    return ({ ...outcomeMeta, status: 200, kind: 'json', body: { message: 'Question removed from bank; quiz copies are retained' } });
}
async function importIntoQuiz(input) {
    const outcomeMeta = { headers: {}, cookies: [] };
    const row = await withEditableQuiz(pool, input.params.id, async (client) => {
        const q = (await repository.findBankQuestion([input.params.bankId], client)).rows[0];
        if (!q)
            throw Object.assign(new Error('Bank question not found'), { status: 404 });
        if (!BANK_FORMATS.includes(q.format))
            throw Object.assign(new Error('This bank entry cannot be used in a quiz'), { status: 409 });
        return (await repository.insertQuizCopy([input.params.id, q.question, q.format, q.category, q.option_a, q.option_b, q.option_c, q.option_d, q.correct_option, q.model_answer], client)).rows[0];
    });
    return ({ ...outcomeMeta, status: 201, kind: 'json', body: row });
}
module.exports = { listQuestions, saveFromQuiz, updateQuestion, deleteQuestion, importIntoQuiz, validQuestion };
