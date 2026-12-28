import { readFileSync } from 'node:fs'
import { render,screen,within } from '@testing-library/react'
import MaterialsLocalPreview from './MaterialsLocalPreview'
import { adaptRepository } from '../../../lib/repository'
const f=JSON.parse(readFileSync('../tests/fixtures/materials_local_preview.json','utf8'))
test('actual separate windows show all fixed mandatory courses, unavailable projects, lab choice and unresolved degree range',()=>{
 render(<MaterialsLocalPreview early={f.early} late={f.late}/>)
 expect(screen.getByText(/178–179 ש״ס/)).toHaveTextContent('151.5 נ״ז משוקללות')
 expect(screen.getAllByText('מכסת התואר טעונה בירור')).toHaveLength(2)
 expect(screen.getByText('קורסי חובה מוצגים: 21')).toBeInTheDocument()
 expect(screen.getByText('קורסי חובה מוצגים: 19')).toBeInTheDocument()
 for(const id of ['0581-4122','0581-4123']){
  expect(screen.getByText(new RegExp(id)).closest('li')).toHaveTextContent('קורס חובה, אין היצע מאומת השנה; לא ניתן לשבץ')
  expect(screen.getByText(new RegExp(id)).closest('li')).toHaveTextContent('5 ש״ס / 5 נ״ז משוקללות')
 }
 expect(screen.queryByText(/0581-4117|0581-4118/)).not.toBeInTheDocument()
 const labs=within(screen.getByRole('region',{name:'בחירת מעבדה מתקדמת'}))
 expect(labs.getByText(/יש לבחור מעבדה אחת בלבד/)).toBeInTheDocument()
 expect(labs.getByText(/0581-3132/)).toHaveTextContent('year_4_semester_a')
 expect(labs.getByText(/0581-3134/)).toHaveTextContent('year_4_semester_a')
 expect(adaptRepository(f.early).totalCourses).toBe(0)
 expect(adaptRepository(f.late).totalCourses).toBe(23)
})
test('explicit local reader rejects swapped windows, missing source and canceled project',()=>{
 expect(()=>render(<MaterialsLocalPreview early={f.late} late={f.early}/>)).toThrow()
 const wrong=JSON.parse(JSON.stringify(f.late));delete wrong.metadata.program_requirements_validation.degree_amount_review
 expect(()=>render(<MaterialsLocalPreview early={f.early} late={wrong}/>)).toThrow()
 const canceled=JSON.parse(JSON.stringify(f.late));canceled.semesters[0].courses[0].course_id='0581-4117'
 expect(()=>render(<MaterialsLocalPreview early={f.early} late={canceled}/>)).toThrow()
})
