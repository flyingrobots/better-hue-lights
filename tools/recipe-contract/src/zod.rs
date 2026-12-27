//! The Zod module of one schema, rendered by `wesley-zod`.

use std::error::Error;

use bumpalo::Bump;
use wesley_ir::{TypeDefinition, TypeKind, WesleyIR};
use wesley_zod::{
    ContractField, ContractLiteral, ContractSchema as Shape, FieldPresence, LengthBounds,
    NumberBounds, NumberKind, ObjectClosure, Pattern, ValidatedPattern, emit_contract_zod,
};

use crate::contract::{Root, Rule, members, rule, single_value};

/// The field that tells the layers apart.
const KIND: &str = "kind";

pub fn module(ir: &WesleyIR, root: &Root<'_>) -> Result<String, Box<dyn Error>> {
    let memory = Bump::new();
    let shapes = Shapes {
        ir,
        memory: &memory,
    };
    let schema = shapes.object(root.definition, root.optional)?;
    Ok(emit_contract_zod(root.name, &schema)?)
}

struct Shapes<'a> {
    ir: &'a WesleyIR,
    memory: &'a Bump,
}

impl<'a> Shapes<'a> {
    fn definition(&self, ty: &'a TypeDefinition) -> Result<Shape<'a>, String> {
        let shape = match ty.kind {
            TypeKind::Object => self.object(ty, None)?,
            TypeKind::Enum => Shape::Literal(ContractLiteral::String(single_value(ty)?)),
            TypeKind::Union => {
                let members = members(self.ir, ty)?
                    .into_iter()
                    .map(|member| self.definition(member))
                    .collect::<Result<Vec<_>, _>>()?;
                Shape::Discriminated {
                    key: KIND,
                    members: self.memory.alloc_slice_copy(&members),
                }
            }
            _ => return Err(format!("{}: this kind of type is not supported", ty.name)),
        };
        Ok(self.described(shape, ty.description.as_deref()))
    }

    fn object(&self, ty: &'a TypeDefinition, optional: Option<&str>) -> Result<Shape<'a>, String> {
        let mut fields = Vec::new();
        for field in &ty.fields {
            let schema = match rule(self.ir, &ty.name, field)? {
                Rule::Number { min, max } => Shape::Number {
                    kind: NumberKind::Number,
                    bounds: NumberBounds {
                        minimum: Some(min),
                        maximum: Some(max),
                    },
                },
                Rule::Text { pattern } => text(pattern)?,
                Rule::List { min, max, of } => Shape::Array {
                    element: self.memory.alloc(self.definition(of)?),
                    bounds: LengthBounds {
                        minimum: Some(min),
                        maximum: Some(max),
                    },
                },
                Rule::One(of) => self.definition(of)?,
            };
            let can_be_absent = field.r#type.nullable || optional == Some(field.name.as_str());
            fields.push(ContractField {
                name: &field.name,
                schema: self.described(schema, field.description.as_deref()),
                presence: if can_be_absent {
                    FieldPresence::Optional
                } else {
                    FieldPresence::Required
                },
                nullable: false,
            });
        }
        Ok(Shape::Object {
            fields: self.memory.alloc_slice_copy(&fields),
            closure: ObjectClosure::Closed,
        })
    }

    fn described(&self, shape: Shape<'a>, text: Option<&'a str>) -> Shape<'a> {
        match text {
            Some(text) => Shape::Described {
                shape: self.memory.alloc(shape),
                text,
            },
            None => shape,
        }
    }
}

fn text(source: &str) -> Result<Shape<'_>, String> {
    // The script that runs this program imports the module it writes, and that compiles every pattern.
    let pattern = ValidatedPattern::new(Pattern { source, flags: "u" }, |_| Ok(()))
        .map_err(|error| error.to_string())?;
    Ok(Shape::Text {
        pattern: Some(pattern),
        bounds: LengthBounds::default(),
    })
}
