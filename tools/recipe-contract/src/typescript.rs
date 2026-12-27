//! The TypeScript module with every type in the SDL.

use std::error::Error;

use wesley_ir::{TypeDefinition, TypeKind, WesleyIR};
use wesley_typescript_syntax::{Declaration, Module, Property, TsType, print_module};

use crate::contract::{Contract, Root, Rule, rule, single_value};

pub fn module(ir: &WesleyIR, contract: &Contract<'_>) -> Result<String, Box<dyn Error>> {
    let mut declarations = Vec::new();
    // An enum with one value appears as that value where it is used.
    for ty in ir.types.iter().filter(|ty| ty.kind != TypeKind::Enum) {
        declarations.push(declaration(
            ir,
            &Root {
                name: &ty.name,
                definition: ty,
                optional: None,
            },
        )?);
    }
    declarations.push(declaration(ir, &contract.draft())?);
    Ok(print_module(&Module {
        doc: None,
        declarations,
    })?)
}

fn declaration(ir: &WesleyIR, root: &Root<'_>) -> Result<Declaration, String> {
    let ty = root.definition;
    Ok(Declaration::TypeAlias {
        name: root.name.to_owned(),
        doc: ty.description.clone(),
        ty: match ty.kind {
            TypeKind::Object => TsType::Object(properties(ir, ty, root.optional)?),
            TypeKind::Union => {
                TsType::Union(ty.union_members.iter().cloned().map(TsType::Ref).collect())
            }
            _ => return Err(format!("{}: this kind of type is not supported", ty.name)),
        },
    })
}

fn properties(
    ir: &WesleyIR,
    ty: &TypeDefinition,
    optional: Option<&str>,
) -> Result<Vec<Property>, String> {
    ty.fields
        .iter()
        .map(|field| {
            Ok(Property {
                name: field.name.clone(),
                doc: field.description.clone(),
                optional: field.r#type.nullable || optional == Some(field.name.as_str()),
                readonly: false,
                ty: match rule(ir, &ty.name, field)? {
                    Rule::Number { .. } => TsType::Number,
                    Rule::Text { .. } => TsType::String,
                    Rule::List { of, .. } => TsType::Array(Box::new(named(of)?)),
                    Rule::One(of) => named(of)?,
                },
            })
        })
        .collect()
}

fn named(ty: &TypeDefinition) -> Result<TsType, String> {
    Ok(match ty.kind {
        TypeKind::Enum => TsType::StringLiteral(single_value(ty)?.to_owned()),
        _ => TsType::Ref(ty.name.clone()),
    })
}
